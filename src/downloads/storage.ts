/**
 * File-system access for downloads (expo-file-system). Everything lives under
 * `<documents>/downloads/<dirName>/` (documents, not cache: the OS may evict cache).
 * `Paths` is read lazily so importing this module never touches native code (web, tests).
 */
import { Directory, File, Paths } from 'expo-file-system';
import { buildLocalUri, DOWNLOADS_DIR } from '@/downloads/paths';
import type { DownloadRecord } from '@/downloads/types';

export function documentsUri(): string {
  return Paths.document.uri;
}

export function downloadDir(dirName: string): Directory {
  return new Directory(Paths.document, DOWNLOADS_DIR, dirName);
}

export function ensureDownloadDir(dirName: string): Directory {
  const dir = downloadDir(dirName);
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

export function downloadFile(dirName: string, name: string): File {
  return new File(downloadDir(dirName), name);
}

/** Absolute file:// URI for a file of a download (computed at use time, never stored). */
export function localUriFor(dirName: string, name: string): string {
  return buildLocalUri(documentsUri(), dirName, name);
}

export function deleteDownloadDir(dirName: string): void {
  try {
    const dir = downloadDir(dirName);
    if (dir.exists) dir.delete();
  } catch {
    /* already gone */
  }
}

export function fileSize(dirName: string, name: string): number {
  try {
    const f = downloadFile(dirName, name);
    return f.exists ? f.size : 0;
  } catch {
    return 0;
  }
}

export function dirSize(dirName: string): number {
  try {
    const dir = downloadDir(dirName);
    return dir.exists ? (dir.size ?? 0) : 0;
  } catch {
    return 0;
  }
}

export function localFileExists(dirName: string, name: string): boolean {
  try {
    const f = downloadFile(dirName, name);
    return f.exists && f.size > 0;
  } catch {
    return false;
  }
}

export function readJson<T>(dirName: string, name: string): T | null {
  try {
    const f = downloadFile(dirName, name);
    if (!f.exists) return null;
    return JSON.parse(f.textSync()) as T;
  } catch {
    return null;
  }
}

export function writeJson(dirName: string, name: string, value: unknown): void {
  ensureDownloadDir(dirName);
  downloadFile(dirName, name).write(JSON.stringify(value));
}

export function writeText(dirName: string, name: string, text: string): void {
  ensureDownloadDir(dirName);
  downloadFile(dirName, name).write(text);
}

export function deleteFile(dirName: string, name: string): void {
  try {
    const f = downloadFile(dirName, name);
    if (f.exists) f.delete();
  } catch {
    /* ignore */
  }
}

/** Free bytes on the device; NaN when unknown. */
export function availableSpace(): number {
  try {
    return Paths.availableDiskSpace;
  } catch {
    return NaN;
  }
}

/** Read a local file:// URI as text (downloaded subtitles / playlists). */
export async function readLocalText(uri: string): Promise<string> {
  return new File(uri).text();
}

export interface PlayableDownload {
  uri: string;
  isM3U8: boolean;
  quality: string;
  subtitles: { url: string; label: string; srclang: string; format?: string; default?: boolean }[];
}

/** Local playback source for a completed download (absolute URIs computed now), or null. */
export function playableFromRecord(
  record: Pick<DownloadRecord, 'status' | 'dirName' | 'entryFile' | 'kind' | 'subtitles' | 'resolve'> | null | undefined
): PlayableDownload | null {
  if (!record || record.status !== 'completed' || !record.entryFile) return null;
  try {
    if (!localFileExists(record.dirName, record.entryFile)) return null;
    return {
      uri: localUriFor(record.dirName, record.entryFile),
      isM3U8: record.kind === 'hls',
      quality: record.resolve.quality ?? 'Downloaded',
      subtitles: (record.subtitles ?? [])
        .filter((s) => localFileExists(record.dirName, s.file))
        .map((s) => ({
          url: localUriFor(record.dirName, s.file),
          label: s.label,
          srclang: s.srclang,
          format: s.format,
          default: s.default,
        })),
    };
  } catch {
    return null;
  }
}
