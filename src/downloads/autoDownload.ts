/**
 * Auto-download of the next episode: pure decisions (no store, no I/O, no network calls).
 * The caller (player completion) reads the network state and the store and passes them in.
 */
import type { DownloadRecord } from '@/downloads/types';
import { downloadIdFor } from '@/downloads/paths';

export type AutoDownloadScope = 'watching' | 'selected';

export interface AutoDownloadPrefs {
  enabled: boolean;
  /** Only enqueue on Wi-Fi (unknown network counts as not Wi-Fi). */
  wifiOnly: boolean;
  /** Max auto-downloads waiting / in progress at once. */
  maxQueued: number;
  /** 'watching': shows marked Watching or in Continue Watching. 'selected': only opted-in shows. */
  scope: AutoDownloadScope;
  /** Opted-in shows (key: malId) for scope 'selected'. */
  shows: Record<string, true>;
  /** Delete auto-downloaded episodes once they are watched. */
  deleteWatched: boolean;
}

export const AUTO_DOWNLOAD_MAX_OPTIONS = [1, 2, 3, 5] as const;

export const DEFAULT_AUTO_DOWNLOAD_PREFS: AutoDownloadPrefs = {
  enabled: false,
  wifiOnly: true,
  maxQueued: 2,
  scope: 'watching',
  shows: {},
  deleteWatched: false,
};

export function mergeAutoDownloadPrefs(persisted?: Partial<AutoDownloadPrefs> | null): AutoDownloadPrefs {
  const p = (persisted ?? {}) as Partial<AutoDownloadPrefs>;
  const d = DEFAULT_AUTO_DOWNLOAD_PREFS;
  const shows: Record<string, true> = {};
  if (p.shows && typeof p.shows === 'object' && !Array.isArray(p.shows)) {
    for (const [k, v] of Object.entries(p.shows)) if (/^\d+$/.test(k) && v === true) shows[k] = true;
  }
  return {
    enabled: typeof p.enabled === 'boolean' ? p.enabled : d.enabled,
    wifiOnly: typeof p.wifiOnly === 'boolean' ? p.wifiOnly : d.wifiOnly,
    maxQueued:
      typeof p.maxQueued === 'number' && Number.isFinite(p.maxQueued) && p.maxQueued >= 1
        ? Math.min(20, Math.round(p.maxQueued))
        : d.maxQueued,
    scope: p.scope === 'selected' || p.scope === 'watching' ? p.scope : d.scope,
    shows,
    deleteWatched: typeof p.deleteWatched === 'boolean' ? p.deleteWatched : d.deleteWatched,
  };
}

/** Structural state the decision needs (subset of the redux root state). */
export interface AutoDownloadState {
  settings?: { autoDownload?: Partial<AutoDownloadPrefs> };
  downloads?: { items?: Record<string, DownloadRecord> };
  watchlist?: { items?: { malId: number; status?: string }[] };
  continueWatching?: { entries?: { malId: number }[] };
  watchHistory?: { byAnime?: Record<string, number[]> };
}

export interface FinishedEpisode {
  malId: number;
  episodeNumber: number;
}

export interface NextEpisodeInfo {
  episodeNumber: number;
  aired: boolean;
}

export interface NetworkInfo {
  /** null = unknown. */
  isWifi: boolean | null;
}

function isPendingStatus(s: DownloadRecord['status']): boolean {
  return s === 'queued' || s === 'resolving' || s === 'downloading' || s === 'paused';
}

/** Auto-downloads not finished yet (count against `maxQueued`). */
export function countPendingAutoDownloads(items: Record<string, DownloadRecord> | undefined): number {
  let n = 0;
  for (const r of Object.values(items ?? {})) if (r?.auto && isPendingStatus(r.status)) n++;
  return n;
}

/** Is this show covered by the auto-download scope? */
export function isShowInAutoScope(state: AutoDownloadState, prefs: AutoDownloadPrefs, malId: number): boolean {
  if (prefs.scope === 'selected') return prefs.shows[String(malId)] === true;
  const item = state.watchlist?.items?.find((i) => i.malId === malId);
  if (item?.status === 'watching') return true;
  return !!state.continueWatching?.entries?.some((e) => e.malId === malId);
}

/**
 * Pure: the episode to auto-download after `finished`, or null. `next` is the next episode the
 * player would play (already skip-filler aware); unknown / not aired / already watched / already
 * downloaded or queued (any record, failed included: no retry loops) -> null.
 */
export function shouldAutoDownload(
  state: AutoDownloadState,
  finished: FinishedEpisode,
  next: NextEpisodeInfo | null,
  net: NetworkInfo
): FinishedEpisode | null {
  const prefs = mergeAutoDownloadPrefs(state.settings?.autoDownload);
  if (!prefs.enabled) return null;
  if (!next || !next.aired || !(next.episodeNumber > finished.episodeNumber)) return null;
  if (prefs.wifiOnly && net.isWifi !== true) return null;
  if (!isShowInAutoScope(state, prefs, finished.malId)) return null;
  if (state.watchHistory?.byAnime?.[String(finished.malId)]?.includes(next.episodeNumber)) return null;
  const items = state.downloads?.items ?? {};
  if (items[downloadIdFor(finished.malId, next.episodeNumber)]) return null;
  if (countPendingAutoDownloads(items) >= prefs.maxQueued) return null;
  return { malId: finished.malId, episodeNumber: next.episodeNumber };
}

/**
 * Pure: completed auto-downloads whose episode is watched (ids to delete). `keep` protects an
 * episode that may still be playing from disk (completion fires before the very end); a show's
 * finale (episode >= its episode count) is always kept.
 */
export function pickWatchedAutoDownloads(
  items: Record<string, DownloadRecord> | undefined,
  watchedByAnime: Record<string, number[]> | undefined,
  keep?: FinishedEpisode | null
): string[] {
  const out: string[] = [];
  for (const r of Object.values(items ?? {})) {
    if (!r?.auto || r.status !== 'completed') continue;
    if (keep && r.malId === keep.malId && r.episodeNumber === keep.episodeNumber) continue;
    // Never auto-delete a show's finale (last episode per the record's episode count).
    const total = r.resolve?.episodes;
    if (typeof total === 'number' && total > 0 && r.episodeNumber >= total) continue;
    if (watchedByAnime?.[String(r.malId)]?.includes(r.episodeNumber)) out.push(r.id);
  }
  return out;
}
