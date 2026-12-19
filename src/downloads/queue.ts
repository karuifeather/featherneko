/** Pure decisions for the download queue (no I/O, no React). */
import type { StreamSource } from '@/utils/streamingApi';
import type { DownloadKind, DownloadRecord, DownloadsState } from '@/downloads/types';

export const MAX_CONCURRENT_DOWNLOADS = 2;
/** Refuse to start a download with less free space than this. */
export const MIN_FREE_BYTES = 500 * 1024 * 1024;
/** Keep this much free while downloading (abort when the known size would eat into it). */
export const FREE_SPACE_MARGIN = 200 * 1024 * 1024;

export const NOT_AVAILABLE_MESSAGE = 'Download is not available for this source.';

export function isActiveStatus(status: DownloadRecord['status']): boolean {
  return status === 'queued' || status === 'resolving' || status === 'downloading';
}

/**
 * Queued downloads to start now (oldest first), keeping at most `max` running. At most one P2P
 * (engine 'torrent') job runs at a time: the in-app torrent engine keeps a single active torrent
 * (preparing one stops every other), so two P2P downloads would kill each other.
 */
export function pickDownloadsToStart(
  records: DownloadRecord[],
  runningIds: ReadonlySet<string>,
  max = MAX_CONCURRENT_DOWNLOADS
): string[] {
  const slots = max - runningIds.size;
  if (slots <= 0) return [];
  let torrentBusy = records.some((r) => runningIds.has(r.id) && r.resolve?.engine === 'torrent');
  const out: string[] = [];
  for (const r of records
    .filter((x) => x.status === 'queued' && !runningIds.has(x.id))
    .sort((a, b) => a.createdAt - b.createdAt)) {
    if (out.length >= slots) break;
    if (r.resolve?.engine === 'torrent') {
      if (torrentBusy) continue;
      torrentBusy = true;
    }
    out.push(r.id);
  }
  return out;
}

/** Transfers don't survive the app being killed: anything mid-flight comes back paused. */
export function normalizeAfterRestart(state: DownloadsState | undefined | null): DownloadsState {
  const items: DownloadsState['items'] = {};
  for (const [id, r] of Object.entries(state?.items ?? {})) {
    if (!r || typeof r !== 'object' || typeof r.malId !== 'number') continue;
    items[id] = r.status === 'resolving' || r.status === 'downloading' ? { ...r, status: 'paused' } : r;
  }
  return { items };
}

export function hasEnoughSpace(availableBytes: number, requiredBytes = 0): boolean {
  if (!Number.isFinite(availableBytes) || availableBytes <= 0) return true; // unknown: don't block
  if (availableBytes < MIN_FREE_BYTES) return false;
  if (requiredBytes > 0 && requiredBytes > availableBytes - FREE_SPACE_MARGIN) return false;
  return true;
}

/** Expired / forbidden link: resolve the stream again instead of failing. */
export function shouldReResolve(error: unknown): boolean {
  const status = (error as { response?: { status?: number } })?.response?.status;
  if (status === 401 || status === 403 || status === 404 || status === 410) return true;
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return /\b(401|403|404|410)\b|forbidden|expired|unauthori[sz]ed/i.test(msg);
}

/**
 * How a source would be downloaded on `platform`, or null when it can't be. HLS is downloaded on
 * iOS too (local playlist + segments for AVPlayer); AES-128 HLS is refused there later, at plan time
 * (see buildLocalHlsPlan `allowAes128`).
 */
export function downloadKindFor(
  source: Pick<StreamSource, 'url' | 'isM3U8' | 'streamType'>,
  platform: string
): DownloadKind | null {
  if (platform === 'web') return null;
  if (!/^https?:\/\//i.test(source.url)) return null;
  if (source.streamType === 'dash' || source.streamType === 'embed' || /\.mpd(\?|$)/i.test(source.url)) return null;
  const isHls = source.isM3U8 || source.streamType === 'hls' || /\.m3u8(\?|$)/i.test(source.url);
  if (isHls) return platform === 'android' || platform === 'ios' ? 'hls' : null;
  return 'mp4';
}

function heightOf(q: string | undefined): number {
  const m = /(\d{3,4})p?/i.exec(q ?? '');
  return m ? Number(m[1]) : 0;
}

/**
 * Best downloadable source: the saved quality when present, else the highest; progressive files
 * win ties over HLS (single request, no playlist rewriting), and on iOS win outright.
 */
export function pickDownloadSource(
  sources: StreamSource[],
  platform: string,
  quality?: string
): { source: StreamSource; kind: DownloadKind } | null {
  const usable = sources
    .map((source) => ({ source, kind: downloadKindFor(source, platform) }))
    .filter((x): x is { source: StreamSource; kind: DownloadKind } => x.kind != null);
  if (!usable.length) return null;
  if (quality) {
    const same = usable.find((x) => x.source.quality === quality);
    if (same) return same;
  }
  const kindRank = (k: DownloadKind) => (k === 'mp4' ? 0 : 1);
  return [...usable].sort(
    (a, b) =>
      // iOS: HLS only as a fallback (local AVPlayer HLS is unverified; AES-128 would be refused).
      (platform === 'ios' ? kindRank(a.kind) - kindRank(b.kind) : 0) ||
      heightOf(b.source.quality) - heightOf(a.source.quality) ||
      kindRank(a.kind) - kindRank(b.kind)
  )[0];
}
