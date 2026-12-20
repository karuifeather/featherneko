/** Pure restore planning: preview counts + merged/replaced slice states. */
import type { BackupCustomLists, BackupData, BackupFile, BackupSourceState } from './format';
import type { ContinueWatchingEntry } from '@/state/continueWatchingSlice';
import { cleanShowPlaybackMap, mergeShowPlaybackMaps } from '@/utils/showPlaybackPrefs';

export type RestoreMode = 'merge' | 'replace';

export interface BackupCounts {
  watchlist: number;
  watchHistoryAnime: number;
  watchedEpisodes: number;
  progressEntries: number;
  continueWatching: number;
  inbox: number;
  customLists: number;
  hasSettings: boolean;
  hasSecrets: boolean;
}

export function summarizeBackup(data: BackupData): BackupCounts {
  return {
    watchlist: data.watchlist.length,
    watchHistoryAnime: Object.keys(data.watchHistory).length,
    watchedEpisodes: Object.values(data.watchHistory).reduce((a, e) => a + e.length, 0),
    progressEntries: Object.keys(data.episodeProgress.byKey).length,
    continueWatching: data.continueWatching.length,
    inbox: data.notifications.items.length,
    customLists: data.customLists?.lists.length ?? 0,
    hasSettings: Object.keys(data.settings).length > 0,
    hasSecrets: !!data.secrets,
  };
}

/** Slice states to write over the current ones (only keys present are replaced). */
export interface RestoreSlices {
  watchlist: { items: unknown[] };
  /** watchedAt omitted (e.g. sync) keeps the current dates. */
  watchHistory: { byAnime: Record<string, number[]>; watchedAt?: Record<string, number> };
  episodeProgress: { byKey: Record<string, number>; durationByKey: Record<string, number> };
  continueWatching: { entries: ContinueWatchingEntry[]; maxEntries: number };
  notifications: { items: unknown[]; lastAired: Record<string, number> };
  settings: Record<string, unknown>;
  /** Absent when the backup predates custom lists: local lists are left untouched. */
  customLists?: BackupCustomLists;
}

/**
 * Union of local and incoming lists by id. A list on both sides keeps the local name/emoji/color
 * and order, with incoming items it lacks appended. Lists only in the backup are appended.
 * Deleting a list locally and then merging an older backup brings it back (union semantics).
 */
export function mergeCustomLists(
  local: { lists?: BackupCustomLists['lists']; animeById?: BackupCustomLists['animeById'] } | undefined,
  incoming: BackupCustomLists
): BackupCustomLists {
  const lists = (local?.lists ?? []).map((l) => ({ ...l, itemIds: [...l.itemIds] }));
  const byId = new Map(lists.map((l) => [l.id, l]));
  for (const inc of incoming.lists) {
    const cur = byId.get(inc.id);
    if (cur) {
      const have = new Set(cur.itemIds);
      for (const id of inc.itemIds) if (!have.has(id)) cur.itemIds.push(id);
    } else {
      const copy = { ...inc, itemIds: [...inc.itemIds] };
      lists.push(copy);
      byId.set(copy.id, copy);
    }
  }
  // Local card data wins; incoming fills the gaps.
  const animeById = { ...incoming.animeById, ...(local?.animeById ?? {}) };
  return { lists, animeById };
}

const DEFAULT_MAX_CW = 20;
const MAX_INBOX = 100;

function mergeByKey<T>(local: T[], incoming: T[], key: (t: T) => string | number, stamp: (t: T) => number): T[] {
  const map = new Map<string | number, T>();
  for (const t of local) map.set(key(t), t);
  for (const t of incoming) {
    const cur = map.get(key(t));
    // Newer wins; ties keep the local entry.
    if (!cur || stamp(t) > stamp(cur)) map.set(key(t), t);
  }
  return [...map.values()];
}

export function planRestore(
  state: BackupSourceState & { continueWatching?: { entries?: ContinueWatchingEntry[]; maxEntries?: number } },
  backup: BackupFile,
  mode: RestoreMode
): RestoreSlices {
  const d = backup.data;
  const cur = {
    wl: state.watchlist?.items ?? [],
    hist: state.watchHistory?.byAnime ?? {},
    histAt: state.watchHistory?.watchedAt ?? {},
    byKey: state.episodeProgress?.byKey ?? {},
    dur: state.episodeProgress?.durationByKey ?? {},
    cw: state.continueWatching?.entries ?? [],
    inbox: state.notifications?.items ?? [],
    aired: state.notifications?.lastAired ?? {},
  };
  const maxCw = state.continueWatching?.maxEntries ?? DEFAULT_MAX_CW;
  const replace = mode === 'replace';

  // Settings: replace overwrites the backed-up keys; merge keeps this device's settings
  // (settings carry no per-entry timestamps).
  const settings: Record<string, unknown> = {};
  if (replace) {
    for (const [k, v] of Object.entries(d.settings)) if (v !== undefined) settings[k] = v;
    if (d.secrets) {
      settings.debridTokens = { ...d.secrets.debridTokens };
      settings.realDebridApiToken = d.secrets.debridTokens.realdebrid;
    }
  } else {
    // Per-show playback prefs: add shows this device doesn't know yet (local wins per show).
    if (d.settings.showPlayback) {
      settings.showPlayback = mergeShowPlaybackMaps(
        cleanShowPlaybackMap(state.settings?.showPlayback),
        d.settings.showPlayback
      );
    }
  }
  if (!replace && d.secrets) {
    // Fill only tokens that are empty locally.
    const local = ((state.settings?.debridTokens ?? {}) as Record<string, string>);
    const merged = { ...d.secrets.debridTokens } as Record<string, string>;
    for (const [k, v] of Object.entries(local)) if (v) merged[k] = v;
    settings.debridTokens = merged;
    settings.realDebridApiToken = merged.realdebrid ?? '';
  }

  if (replace) {
    return {
      watchlist: { items: [...d.watchlist] },
      watchHistory: { byAnime: { ...d.watchHistory }, watchedAt: { ...(d.watchHistoryAt ?? {}) } },
      episodeProgress: { byKey: { ...d.episodeProgress.byKey }, durationByKey: { ...d.episodeProgress.durationByKey } },
      continueWatching: {
        entries: [...d.continueWatching].sort((a, b) => b.lastWatchedAt - a.lastWatchedAt).slice(0, maxCw),
        maxEntries: maxCw,
      },
      notifications: { items: [...d.notifications.items], lastAired: { ...d.notifications.lastAired } },
      settings,
      ...(d.customLists
        ? {
            customLists: {
              lists: d.customLists.lists.map((l) => ({ ...l, itemIds: [...l.itemIds] })),
              animeById: { ...d.customLists.animeById },
            },
          }
        : {}),
    };
  }

  const watchlist = mergeByKey(cur.wl, d.watchlist, (i) => i.malId, (i) => i.addedAt ?? 0);

  const byAnime: Record<string, number[]> = { ...cur.hist };
  for (const [k, eps] of Object.entries(d.watchHistory)) {
    byAnime[k] = [...new Set([...(byAnime[k] ?? []), ...eps])].sort((a, b) => a - b);
  }

  // Watch dates: keep the earliest time an episode was finished.
  const watchedAt = { ...cur.histAt };
  for (const [k, v] of Object.entries(d.watchHistoryAt ?? {})) {
    watchedAt[k] = watchedAt[k] > 0 ? Math.min(watchedAt[k], v) : v;
  }

  // Progress: keep the furthest position; durations: prefer local.
  const byKey = { ...cur.byKey };
  for (const [k, v] of Object.entries(d.episodeProgress.byKey)) byKey[k] = Math.max(byKey[k] ?? 0, v);
  const durationByKey = { ...d.episodeProgress.durationByKey, ...cur.dur };

  const entries = mergeByKey(cur.cw, d.continueWatching, (e) => e.malId, (e) => e.lastWatchedAt ?? 0)
    .sort((a, b) => b.lastWatchedAt - a.lastWatchedAt)
    .slice(0, maxCw);

  const readIds = new Set(cur.inbox.filter((i) => i.read).map((i) => i.id));
  const items = mergeByKey(cur.inbox, d.notifications.items, (i) => i.id, (i) => i.createdAt ?? 0)
    .map((i) => (readIds.has(i.id) && !i.read ? { ...i, read: true } : i))
    .sort((a, b) => b.createdAt - a.createdAt || b.airingAt - a.airingAt)
    .slice(0, MAX_INBOX);
  const lastAired = { ...cur.aired };
  for (const [k, v] of Object.entries(d.notifications.lastAired)) lastAired[k] = Math.max(lastAired[k] ?? 0, v);

  return {
    watchlist: { items: watchlist },
    watchHistory: { byAnime, watchedAt },
    episodeProgress: { byKey, durationByKey },
    continueWatching: { entries, maxEntries: maxCw },
    notifications: { items, lastAired },
    settings,
    ...(d.customLists ? { customLists: mergeCustomLists(state.customLists, d.customLists) } : {}),
  };
}
