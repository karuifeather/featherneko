/**
 * Backup file format (versioned JSON). Pure: no React / redux-store imports, so the same
 * serializers/validators can be reused by a future AniList/MAL sync.
 */
import type { WatchlistItem, WatchlistStatus } from '@/state/watchlistSlice';
import type { ContinueWatchingEntry } from '@/state/continueWatchingSlice';
import type { InboxItem } from '@/state/notificationsSlice';
import type { DebridTokenMap } from '@/state/settingsSlice';
import type { CustomList, ListAnime } from '@/state/customListsSlice';
import { mergePlaybackPrefs, type PlaybackPrefs } from '@/utils/playbackPrefs';
import { cleanShowPlaybackMap, type ShowPlaybackMap } from '@/utils/showPlaybackPrefs';

export const BACKUP_APP_ID = 'featherneko';
export const BACKUP_KIND = 'backup';
export const BACKUP_VERSION = 1;

export interface BackupSettings {
  theme?: 'dark' | 'light' | 'system';
  streamingMode?: string;
  debridProvider?: string;
  playback?: PlaybackPrefs;
  torrentPrefs?: Record<string, unknown>;
  directPrefs?: Record<string, unknown>;
  kuhiApiUrl?: string;
  matureContent?: boolean;
  titleLanguage?: 'english' | 'romaji';
  newEpisodeAlerts?: boolean;
  alarmStyleAlerts?: boolean;
  /** Optional (added later): per-show playback overrides keyed by malId. */
  showPlayback?: ShowPlaybackMap;
}

/** Custom lists (local only, never synced to AniList/MAL). */
export interface BackupCustomLists {
  lists: CustomList[];
  animeById: Record<string, ListAnime>;
}

export interface BackupSecrets {
  debridTokens: DebridTokenMap;
}

export interface BackupData {
  watchlist: WatchlistItem[];
  watchHistory: Record<string, number[]>;
  /** "malId-episodeNumber" -> first finished (ms). Optional: older backups have none. */
  watchHistoryAt?: Record<string, number>;
  episodeProgress: { byKey: Record<string, number>; durationByKey: Record<string, number> };
  continueWatching: ContinueWatchingEntry[];
  notifications: { items: InboxItem[]; lastAired: Record<string, number> };
  settings: BackupSettings;
  /**
   * Optional: backups made before custom lists existed have no field. Missing means "unknown"
   * (restore leaves local lists alone); an empty object means "no lists".
   */
  customLists?: BackupCustomLists;
  /** Only present when the user explicitly opted in to include secrets. */
  secrets?: BackupSecrets;
}

export interface BackupFile {
  app: typeof BACKUP_APP_ID;
  kind: typeof BACKUP_KIND;
  version: number;
  exportedAt: number;
  data: BackupData;
}

/** Structural subset of the redux root state that is backed up. */
export interface BackupSourceState {
  watchlist?: { items?: WatchlistItem[] };
  watchHistory?: { byAnime?: Record<string, number[]>; watchedAt?: Record<string, number> };
  episodeProgress?: { byKey?: Record<string, number>; durationByKey?: Record<string, number> };
  continueWatching?: { entries?: ContinueWatchingEntry[] };
  notifications?: { items?: InboxItem[]; lastAired?: Record<string, number> };
  customLists?: { lists?: CustomList[]; animeById?: Record<string, ListAnime> };
  settings?: Record<string, unknown> & {
    playback?: Partial<PlaybackPrefs>;
    debridTokens?: Partial<DebridTokenMap>;
    realDebridApiToken?: string;
  };
}

const DEBRID_IDS = ['realdebrid', 'alldebrid', 'torbox', 'premiumize'] as const;

export function buildBackup(
  state: BackupSourceState,
  opts: { includeSecrets?: boolean; now?: number } = {}
): BackupFile {
  const s = state.settings ?? {};
  const data: BackupData = {
    watchlist: [...(state.watchlist?.items ?? [])],
    watchHistory: { ...(state.watchHistory?.byAnime ?? {}) },
    watchHistoryAt: { ...(state.watchHistory?.watchedAt ?? {}) },
    episodeProgress: {
      byKey: { ...(state.episodeProgress?.byKey ?? {}) },
      durationByKey: { ...(state.episodeProgress?.durationByKey ?? {}) },
    },
    continueWatching: [...(state.continueWatching?.entries ?? [])],
    notifications: {
      items: [...(state.notifications?.items ?? [])],
      lastAired: { ...(state.notifications?.lastAired ?? {}) },
    },
    // Whitelist: secrets (debrid tokens), vault flag and OS-scheduled reminders are never copied here.
    settings: {
      theme: s.theme as BackupSettings['theme'],
      streamingMode: s.streamingMode as string | undefined,
      debridProvider: s.debridProvider as string | undefined,
      playback: mergePlaybackPrefs(s.playback),
      torrentPrefs: s.torrentPrefs as Record<string, unknown> | undefined,
      directPrefs: s.directPrefs as Record<string, unknown> | undefined,
      kuhiApiUrl: s.kuhiApiUrl as string | undefined,
      matureContent: s.matureContent as boolean | undefined,
      titleLanguage: s.titleLanguage === 'romaji' ? 'romaji' : s.titleLanguage === 'english' ? 'english' : undefined,
      newEpisodeAlerts: s.newEpisodeAlerts as boolean | undefined,
      alarmStyleAlerts: s.alarmStyleAlerts as boolean | undefined,
    },
    customLists: {
      lists: (state.customLists?.lists ?? []).map((l) => ({ ...l, itemIds: [...l.itemIds] })),
      animeById: { ...(state.customLists?.animeById ?? {}) },
    },
  };
  const showPlayback = cleanShowPlaybackMap(s.showPlayback);
  if (Object.keys(showPlayback).length) data.settings.showPlayback = showPlayback;
  if (opts.includeSecrets) {
    const tokens = {} as DebridTokenMap;
    for (const id of DEBRID_IDS) {
      tokens[id] = s.debridTokens?.[id] || (id === 'realdebrid' ? s.realDebridApiToken : '') || '';
    }
    data.secrets = { debridTokens: tokens };
  }
  return {
    app: BACKUP_APP_ID,
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    exportedAt: opts.now ?? Date.now(),
    data,
  };
}

export function serializeBackup(file: BackupFile): string {
  return JSON.stringify(file, null, 2);
}

export function backupFileName(now: number = Date.now()): string {
  const d = new Date(now).toISOString().slice(0, 10);
  return `featherneko-backup-${d}.json`;
}

// ---------- validation ----------

export type ParseResult = { ok: true; backup: BackupFile } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isId = (v: unknown): v is number => isNum(v) && v > 0;
const STATUSES: WatchlistStatus[] = ['watching', 'plan', 'on_hold', 'completed', 'dropped'];

function addTitles(item: { titleEnglish?: string; titleRomaji?: string }, e: Record<string, unknown>) {
  if (typeof e.titleEnglish === 'string' && e.titleEnglish) item.titleEnglish = e.titleEnglish;
  if (typeof e.titleRomaji === 'string' && e.titleRomaji) item.titleRomaji = e.titleRomaji;
}

function cleanWatchlist(raw: unknown): WatchlistItem[] {
  if (!Array.isArray(raw)) return [];
  const out: WatchlistItem[] = [];
  const seen = new Set<number>();
  for (const e of raw) {
    if (!isObj(e) || !isId(e.malId) || typeof e.title !== 'string' || !e.title) continue;
    if (seen.has(e.malId)) continue;
    seen.add(e.malId);
    const item: WatchlistItem = {
      malId: e.malId,
      title: e.title,
      coverImage: typeof e.coverImage === 'string' ? e.coverImage : '',
      addedAt: isNum(e.addedAt) ? e.addedAt : 0,
    };
    if (isId(e.anilistId)) item.anilistId = e.anilistId;
    addTitles(item, e);
    if (STATUSES.includes(e.status as WatchlistStatus)) item.status = e.status as WatchlistStatus;
    if (e.hidden === true) item.hidden = true;
    out.push(item);
  }
  return out;
}

function cleanCard(e: unknown): ListAnime | null {
  if (!isObj(e) || !isId(e.malId) || typeof e.title !== 'string' || !e.title) return null;
  const card: ListAnime = {
    malId: e.malId,
    title: e.title,
    coverImage: typeof e.coverImage === 'string' ? e.coverImage : '',
  };
  if (isId(e.anilistId)) card.anilistId = e.anilistId;
  addTitles(card, e);
  return card;
}

/** Undefined when the backup has no (usable) customLists field, so restore can tell old backups apart. */
function cleanCustomLists(raw: unknown): BackupCustomLists | undefined {
  if (!isObj(raw)) return undefined;
  const animeById: Record<string, ListAnime> = {};
  if (isObj(raw.animeById)) {
    for (const v of Object.values(raw.animeById)) {
      const card = cleanCard(v);
      if (card) animeById[String(card.malId)] = card;
    }
  }
  const lists: CustomList[] = [];
  const seen = new Set<string>();
  for (const e of Array.isArray(raw.lists) ? raw.lists : []) {
    if (!isObj(e) || typeof e.id !== 'string' || !e.id || seen.has(e.id)) continue;
    const name = typeof e.name === 'string' ? e.name.trim() : '';
    if (!name) continue;
    seen.add(e.id);
    const ids = Array.isArray(e.itemIds) ? e.itemIds.filter((id): id is number => isId(id) && !!animeById[String(id)]) : [];
    const list: CustomList = {
      id: e.id,
      name,
      createdAt: isNum(e.createdAt) ? e.createdAt : 0,
      itemIds: [...new Set(ids)],
    };
    if (typeof e.emoji === 'string' && e.emoji) list.emoji = e.emoji;
    if (typeof e.color === 'string' && e.color) list.color = e.color;
    lists.push(list);
  }
  // Keep only cards some list references.
  const used = new Set(lists.flatMap((l) => l.itemIds));
  for (const k of Object.keys(animeById)) if (!used.has(Number(k))) delete animeById[k];
  return { lists, animeById };
}

function cleanContinue(raw: unknown): ContinueWatchingEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ContinueWatchingEntry[] = [];
  const seen = new Set<number>();
  for (const e of raw) {
    if (!isObj(e) || !isId(e.malId) || typeof e.title !== 'string' || !e.title) continue;
    if (!isNum(e.episodeNumber) || seen.has(e.malId)) continue;
    seen.add(e.malId);
    const item: ContinueWatchingEntry = {
      malId: e.malId,
      title: e.title,
      coverImage: typeof e.coverImage === 'string' ? e.coverImage : '',
      episodeNumber: e.episodeNumber,
      lastWatchedAt: isNum(e.lastWatchedAt) ? e.lastWatchedAt : 0,
    };
    if (isId(e.anilistId)) item.anilistId = e.anilistId;
    addTitles(item, e);
    if (typeof e.episodeId === 'string') item.episodeId = e.episodeId;
    if (isNum(e.progressSeconds) && e.progressSeconds > 0) item.progressSeconds = e.progressSeconds;
    out.push(item);
  }
  return out;
}

function cleanNumberMap(raw: unknown, positiveOnly = true): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObj(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (isNum(v) && (!positiveOnly || v > 0)) out[k] = v;
  }
  return out;
}

function cleanHistory(raw: unknown): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  if (!isObj(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!/^\d+$/.test(k) || !Array.isArray(v)) continue;
    const eps = [...new Set(v.filter(isNum))].sort((a, b) => a - b);
    if (eps.length) out[k] = eps;
  }
  return out;
}

function cleanInbox(raw: unknown): InboxItem[] {
  if (!Array.isArray(raw)) return [];
  const out: InboxItem[] = [];
  const seen = new Set<string>();
  for (const e of raw) {
    if (!isObj(e) || typeof e.id !== 'string' || seen.has(e.id)) continue;
    if (!isId(e.malId) || typeof e.title !== 'string' || !isNum(e.episode)) continue;
    seen.add(e.id);
    const inbox: InboxItem = {
      id: e.id,
      malId: e.malId,
      anilistId: isId(e.anilistId) ? e.anilistId : undefined,
      title: e.title,
      coverImage: typeof e.coverImage === 'string' ? e.coverImage : undefined,
      episode: e.episode,
      airingAt: isNum(e.airingAt) ? e.airingAt : 0,
      createdAt: isNum(e.createdAt) ? e.createdAt : 0,
      read: e.read === true,
    };
    addTitles(inbox, e);
    out.push(inbox);
  }
  return out;
}

function cleanSettings(raw: unknown): BackupSettings {
  if (!isObj(raw)) return {};
  const out: BackupSettings = {};
  if (raw.theme === 'dark' || raw.theme === 'light' || raw.theme === 'system') out.theme = raw.theme;
  if (typeof raw.streamingMode === 'string') out.streamingMode = raw.streamingMode;
  if (typeof raw.debridProvider === 'string') out.debridProvider = raw.debridProvider;
  if (isObj(raw.playback)) out.playback = mergePlaybackPrefs(raw.playback as Partial<PlaybackPrefs>);
  if (isObj(raw.torrentPrefs)) out.torrentPrefs = raw.torrentPrefs;
  if (isObj(raw.directPrefs)) out.directPrefs = raw.directPrefs;
  if (typeof raw.kuhiApiUrl === 'string') out.kuhiApiUrl = raw.kuhiApiUrl;
  if (typeof raw.matureContent === 'boolean') out.matureContent = raw.matureContent;
  if (raw.titleLanguage === 'english' || raw.titleLanguage === 'romaji') out.titleLanguage = raw.titleLanguage;
  if (typeof raw.newEpisodeAlerts === 'boolean') out.newEpisodeAlerts = raw.newEpisodeAlerts;
  if (typeof raw.alarmStyleAlerts === 'boolean') out.alarmStyleAlerts = raw.alarmStyleAlerts;
  if (isObj(raw.showPlayback)) {
    const showPlayback = cleanShowPlaybackMap(raw.showPlayback);
    if (Object.keys(showPlayback).length) out.showPlayback = showPlayback;
  }
  return out;
}

function cleanSecrets(raw: unknown): BackupSecrets | undefined {
  if (!isObj(raw) || !isObj(raw.debridTokens)) return undefined;
  const t = raw.debridTokens;
  const tokens = {} as DebridTokenMap;
  for (const id of DEBRID_IDS) tokens[id] = typeof t[id] === 'string' ? (t[id] as string) : '';
  return { debridTokens: tokens };
}

/** Parse + validate backup text. Drops malformed entries; rejects wrong app/kind/version. */
export function parseBackup(text: string): ParseResult {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This is not a valid JSON file.' };
  }
  if (!isObj(json) || json.app !== BACKUP_APP_ID || json.kind !== BACKUP_KIND) {
    return { ok: false, error: 'This file is not a FeatherNeko backup.' };
  }
  if (!isNum(json.version) || json.version < 1) {
    return { ok: false, error: 'The backup has no valid version.' };
  }
  if (json.version > BACKUP_VERSION) {
    return {
      ok: false,
      error: `This backup was made by a newer app version (format v${json.version}). Update the app to restore it.`,
    };
  }
  if (!isObj(json.data)) return { ok: false, error: 'The backup contains no data.' };
  const d = json.data;
  const ep = isObj(d.episodeProgress) ? d.episodeProgress : {};
  const n = isObj(d.notifications) ? d.notifications : {};
  const secrets = cleanSecrets(d.secrets);
  const customLists = cleanCustomLists(d.customLists);
  const data: BackupData = {
    watchlist: cleanWatchlist(d.watchlist),
    watchHistory: cleanHistory(d.watchHistory),
    watchHistoryAt: cleanNumberMap(d.watchHistoryAt),
    episodeProgress: { byKey: cleanNumberMap(ep.byKey), durationByKey: cleanNumberMap(ep.durationByKey) },
    continueWatching: cleanContinue(d.continueWatching),
    notifications: { items: cleanInbox(n.items), lastAired: cleanNumberMap(n.lastAired, false) },
    settings: cleanSettings(d.settings),
    ...(customLists ? { customLists } : {}),
    ...(secrets ? { secrets } : {}),
  };
  return {
    ok: true,
    backup: {
      app: BACKUP_APP_ID,
      kind: BACKUP_KIND,
      version: json.version,
      exportedAt: isNum(json.exportedAt) ? json.exportedAt : 0,
      data,
    },
  };
}
