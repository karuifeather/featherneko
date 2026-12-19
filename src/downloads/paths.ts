/** Pure path / naming helpers for downloads (no file-system access). */

export const DOWNLOADS_DIR = 'downloads';

export function downloadIdFor(malId: number, episodeNumber: number): string {
  return `${malId}-${episodeNumber}`;
}

/** Folder name for a download: only safe characters. */
export function dirNameFor(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/** Join a base directory URI (with or without trailing slash) and relative parts. */
export function joinUri(base: string, ...parts: string[]): string {
  let out = base.replace(/\/+$/, '');
  for (const p of parts) {
    const clean = p.replace(/^\/+|\/+$/g, '');
    if (clean) out += `/${clean}`;
  }
  return out;
}

/** Absolute URI of a file inside a download folder, from the documents directory URI. */
export function buildLocalUri(documentsUri: string, dirName: string, file: string): string {
  return joinUri(documentsUri, DOWNLOADS_DIR, dirName, file);
}

/** File extension (without dot) from a URL path; `fallback` when none / unusual. */
export function extensionFromUrl(url: string, fallback: string): string {
  const path = url.split(/[?#]/)[0];
  const last = path.slice(path.lastIndexOf('/') + 1);
  const dot = last.lastIndexOf('.');
  if (dot <= 0) return fallback;
  const ext = last.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,5}$/.test(ext) ? ext : fallback;
}

/** Video file name for a progressive (MP4/MKV) download. */
export function videoFileNameFor(url: string): string {
  const ext = extensionFromUrl(url, 'mp4');
  return `video.${['mp4', 'mkv', 'm4v', 'webm', 'mov'].includes(ext) ? ext : 'mp4'}`;
}

export function subtitleFileName(index: number, url: string, format?: string): string {
  const ext = (format && /^[a-z0-9]{2,5}$/i.test(format) ? format : extensionFromUrl(url, 'vtt')).toLowerCase();
  return `sub_${index}.${ext}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(gb >= 10 ? 0 : 1)} GB`;
  const mb = bytes / 1024 ** 2;
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}
