/**
 * HLS download (Android + iOS): master → variant → every segment / key / init file, then a local
 * media playlist referencing them by relative name. Resumable at segment granularity: files that
 * already exist are skipped, so a re-run after pause / app kill continues where it stopped.
 */
import { File } from 'expo-file-system';
import { parseMasterPlaylist } from '@/components/player/hlsQuality';
import { directFetchText } from '@/utils/direct/http';
import {
  buildLocalHlsPlan,
  isSamePlanShape,
  masterHasExternalAudio,
  pickVariant,
  UnsupportedHlsError,
  type HlsResource,
  type LocalHlsPlanOptions,
} from '@/downloads/hlsPlaylist';
import {
  deleteDownloadDir,
  deleteFile,
  downloadFile,
  ensureDownloadDir,
  fileSize,
  localFileExists,
  readJson,
  writeJson,
  writeText,
} from '@/downloads/storage';

export const HLS_ENTRY_FILE = 'index.m3u8';
const HLS_META_FILE = 'hls.json';
const SEGMENT_CONCURRENCY = 4;

interface HlsMeta {
  segmentCount: number;
  totalDuration: number;
  height?: number;
}

export interface HlsDownloadOptions {
  url: string;
  headers: Record<string, string>;
  quality?: string;
  dirName: string;
  signal: AbortSignal;
  onProgress: (p: { done: number; total: number; bytes: number }) => void;
  fetchText?: (url: string, headers: Record<string, string>) => Promise<string>;
  /** Platform rules for the local playlist (iOS: no AES-128, media segment extensions). */
  plan?: LocalHlsPlanOptions;
}

export interface HlsDownloadResult {
  entryFile: string;
  bytes: number;
  height?: number;
}

function abortError(): Error {
  const e = new Error('Aborted');
  e.name = 'AbortError';
  return e;
}

export async function downloadHls(opts: HlsDownloadOptions): Promise<HlsDownloadResult> {
  const { url, headers, dirName, signal, onProgress } = opts;
  const fetchText = opts.fetchText ?? ((u: string, h: Record<string, string>) => directFetchText(u, h, 20000, { source: null }));

  const first = await fetchText(url, headers);
  let mediaUrl = url;
  let mediaText = first;
  let height: number | undefined;
  if (first.includes('#EXT-X-STREAM-INF')) {
    if (masterHasExternalAudio(first)) {
      throw new UnsupportedHlsError('Streams with separate audio tracks cannot be downloaded yet.');
    }
    const variant = pickVariant(parseMasterPlaylist(first, url), opts.quality);
    if (!variant) throw new UnsupportedHlsError('No playable variant in this stream.');
    mediaUrl = variant.url;
    height = variant.height || undefined;
    mediaText = await fetchText(variant.url, headers);
  }
  if (signal.aborted) throw abortError();

  const plan = buildLocalHlsPlan(mediaText, mediaUrl, opts.plan);
  const prev = readJson<HlsMeta>(dirName, HLS_META_FILE);
  // A different encode (new CDN / variant after re-resolve) must not be mixed with old segments.
  if (prev && !isSamePlanShape(prev, plan)) deleteDownloadDir(dirName);
  ensureDownloadDir(dirName);
  writeJson(dirName, HLS_META_FILE, { segmentCount: plan.segmentCount, totalDuration: plan.totalDuration, height });

  const total = plan.resources.length;
  let done = 0;
  let bytes = 0;
  const pending: HlsResource[] = [];
  for (const res of plan.resources) {
    if (localFileExists(dirName, res.name)) {
      done += 1;
      bytes += fileSize(dirName, res.name);
    } else {
      pending.push(res);
    }
  }
  onProgress({ done, total, bytes });

  // Stop sibling workers on the first hard failure; the caller's signal stops everything.
  const inner = new AbortController();
  const onOuterAbort = () => inner.abort();
  signal.addEventListener('abort', onOuterAbort);
  let failure: unknown = null;

  const fetchOne = async (res: HlsResource) => {
    const partName = `${res.name}.part`;
    for (let attempt = 0; ; attempt++) {
      deleteFile(dirName, partName);
      try {
        await File.downloadFileAsync(res.url, downloadFile(dirName, partName), {
          headers,
          idempotent: true,
          signal: inner.signal,
        });
        downloadFile(dirName, partName).rename(res.name);
        return;
      } catch (e) {
        deleteFile(dirName, partName);
        if (inner.signal.aborted || attempt >= 1 || /\b40[134]\b/.test(String((e as Error)?.message))) throw e;
      }
    }
  };

  let cursor = 0;
  const worker = async () => {
    while (!inner.signal.aborted && cursor < pending.length) {
      const res = pending[cursor++];
      try {
        await fetchOne(res);
      } catch (e) {
        if (!failure && !signal.aborted) failure = e;
        inner.abort();
        return;
      }
      done += 1;
      bytes += fileSize(dirName, res.name);
      onProgress({ done, total, bytes });
    }
  };

  try {
    await Promise.all(Array.from({ length: Math.min(SEGMENT_CONCURRENCY, pending.length) }, worker));
  } finally {
    signal.removeEventListener('abort', onOuterAbort);
  }
  if (signal.aborted) throw abortError();
  if (failure) throw failure;

  writeText(dirName, HLS_ENTRY_FILE, plan.playlist);
  return { entryFile: HLS_ENTRY_FILE, bytes, height };
}
