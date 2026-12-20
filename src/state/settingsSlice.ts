import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { REHYDRATE } from 'redux-persist';
import type { DebridProviderId } from '@/utils/debrid/types';
import { DEFAULT_DIRECT_PROVIDERS } from '@/utils/direct/providers';
import type { DirectProviderId } from '@/utils/direct/types';
import type { StreamingMode } from '@/utils/streamingApi';
import { DEFAULT_ENABLED_PROVIDERS } from '@/utils/torrent/providers';
import type { TorrentProviderId, TorrentQualityFilter } from '@/utils/torrent/types';

import { DEFAULT_PLAYBACK_PREFS, mergePlaybackPrefs, type PlaybackPrefs } from '@/utils/playbackPrefs';
export { DEFAULT_PLAYBACK_PREFS, mergePlaybackPrefs };
export type { PlaybackPrefs };

import { normalizeTitleLanguage, type TitleLanguage } from '@/utils/displayTitle';
import {
  DEFAULT_AUTO_DOWNLOAD_PREFS,
  mergeAutoDownloadPrefs,
  type AutoDownloadPrefs,
} from '@/downloads/autoDownload';
export type { AutoDownloadPrefs };
import {
  cleanShowPlaybackMap,
  patchShowPlaybackPrefs,
  type ShowPlaybackMap,
  type ShowPlaybackPrefs,
} from '@/utils/showPlaybackPrefs';
export type { ShowPlaybackPrefs };

export type ThemeMode = 'dark' | 'light' | 'system';

export interface TorrentPrefs {
  preferSub: boolean;
  minSeeders: number;
  qualityFilter: TorrentQualityFilter;
  excludeBatch: boolean;
  maxResults: number;
  enabledProviders: TorrentProviderId[];
  autoPickTorrent: boolean;
}

export interface DirectPrefs {
  enabledProviders: DirectProviderId[];
  preferredProvider: DirectProviderId | 'auto';
}

export type DebridTokenMap = Record<DebridProviderId, string>;

export interface EpisodeReminder {
  /** AniList airing schedule id */
  id: number;
  malId?: number;
  title: string;
  episode: number;
  /** Unix seconds */
  airingAt: number;
  /** Id returned by the notification scheduler, if any */
  notificationId?: string;
}

interface SettingsState {
  playback: PlaybackPrefs;
  newEpisodeAlerts: boolean;
  /** Loud, alarm-style delivery (max importance, sound, vibration) for episode alerts/reminders. */
  alarmStyleAlerts: boolean;
  reminders: Record<string, EpisodeReminder>;
  theme: ThemeMode;
  streamingMode: StreamingMode;
  debridProvider: DebridProviderId;
  realDebridApiToken: string;
  debridTokens: DebridTokenMap;
  torrentPrefs: TorrentPrefs;
  directPrefs: DirectPrefs;
  kuhiApiUrl: string;
  /** Allow mature (Ecchi) titles in Discover. Off by default. */
  matureContent: boolean;
  /** Opt-in private area (see src/vault). Off by default; no UI/route traces when off. */
  vaultEnabled: boolean;
  /** Which title to show everywhere: English (romaji fallback) or Romaji (English fallback). */
  titleLanguage: TitleLanguage;
  /** Opt-in crash reports (src/crash). Off by default; device-local, never part of backups. */
  crashReportsEnabled: boolean;
  /** Opt-in "Auto-download next episode" (see src/downloads/autoDownload). */
  autoDownload: AutoDownloadPrefs;
  /** Per-show playback overrides (key: malId); see src/utils/showPlaybackPrefs. */
  showPlayback: ShowPlaybackMap;
}

const initialDebridTokens: DebridTokenMap = {
  realdebrid: '',
  alldebrid: '',
  torbox: '',
  premiumize: '',
};

const initialTorrentPrefs: TorrentPrefs = {
  preferSub: true,
  minSeeders: 1,
  qualityFilter: 'any',
  excludeBatch: false,
  maxResults: 30,
  enabledProviders: [...DEFAULT_ENABLED_PROVIDERS],
  autoPickTorrent: false,
};

const initialDirectPrefs: DirectPrefs = {
  enabledProviders: [...DEFAULT_DIRECT_PROVIDERS],
  preferredProvider: 'auto',
};

const initialState: SettingsState = {
  playback: { ...DEFAULT_PLAYBACK_PREFS },
  newEpisodeAlerts: false,
  alarmStyleAlerts: false,
  reminders: {},
  theme: 'dark',
  streamingMode: 'auto',
  debridProvider: 'realdebrid',
  realDebridApiToken: '',
  debridTokens: { ...initialDebridTokens },
  torrentPrefs: initialTorrentPrefs,
  directPrefs: initialDirectPrefs,
  kuhiApiUrl: '',
  matureContent: false,
  vaultEnabled: false,
  titleLanguage: 'english',
  crashReportsEnabled: false,
  autoDownload: { ...DEFAULT_AUTO_DOWNLOAD_PREFS, shows: {} },
  showPlayback: {},
};

function mergeTorrentPrefs(persisted?: Partial<TorrentPrefs>): TorrentPrefs {
  if (!persisted) return initialTorrentPrefs;
  return {
    preferSub: persisted.preferSub ?? initialTorrentPrefs.preferSub,
    minSeeders: persisted.minSeeders ?? initialTorrentPrefs.minSeeders,
    qualityFilter: persisted.qualityFilter ?? initialTorrentPrefs.qualityFilter,
    excludeBatch: persisted.excludeBatch ?? initialTorrentPrefs.excludeBatch,
    maxResults: persisted.maxResults ?? initialTorrentPrefs.maxResults,
    enabledProviders: persisted.enabledProviders?.length
      ? persisted.enabledProviders
      : initialTorrentPrefs.enabledProviders,
    autoPickTorrent: persisted.autoPickTorrent ?? initialTorrentPrefs.autoPickTorrent,
  };
}

function mergeDirectPrefs(persisted?: Partial<DirectPrefs>): DirectPrefs {
  if (!persisted) return initialDirectPrefs;
  return {
    enabledProviders: persisted.enabledProviders?.length
      ? persisted.enabledProviders
      : initialDirectPrefs.enabledProviders,
    preferredProvider: persisted.preferredProvider ?? initialDirectPrefs.preferredProvider,
  };
}

function mergeDebridTokens(
  persisted?: Partial<DebridTokenMap>,
  legacyRdToken?: string
): DebridTokenMap {
  return {
    realdebrid: persisted?.realdebrid || legacyRdToken || '',
    alldebrid: persisted?.alldebrid ?? '',
    torbox: persisted?.torbox ?? '',
    premiumize: persisted?.premiumize ?? '',
  };
}

const settingsSlice = createSlice({
  name: 'settings',
  initialState,
  reducers: {
    setTheme: (state, action: PayloadAction<ThemeMode>) => {
      state.theme = action.payload;
    },
    setStreamingMode: (state, action: PayloadAction<StreamingMode>) => {
      state.streamingMode = action.payload;
    },
    setDebridProvider: (state, action: PayloadAction<DebridProviderId>) => {
      state.debridProvider = action.payload;
    },
    setDebridToken: (
      state,
      action: PayloadAction<{ provider: DebridProviderId; token: string }>
    ) => {
      const { provider, token } = action.payload;
      if (!state.debridTokens) state.debridTokens = { ...initialDebridTokens };
      state.debridTokens[provider] = token;
      if (provider === 'realdebrid') {
        state.realDebridApiToken = token;
      }
    },
    setRealDebridApiToken: (state, action: PayloadAction<string>) => {
      state.realDebridApiToken = action.payload;
      if (!state.debridTokens) state.debridTokens = { ...initialDebridTokens };
      state.debridTokens.realdebrid = action.payload;
    },
    setTorrentPrefs: (state, action: PayloadAction<Partial<TorrentPrefs>>) => {
      state.torrentPrefs = { ...state.torrentPrefs, ...action.payload };
    },
    toggleTorrentProvider: (state, action: PayloadAction<TorrentProviderId>) => {
      const id = action.payload;
      const current = state.torrentPrefs.enabledProviders;
      if (current.includes(id)) {
        state.torrentPrefs.enabledProviders = current.filter((p) => p !== id);
      } else {
        state.torrentPrefs.enabledProviders = [...current, id];
      }
    },
    setDirectPrefs: (state, action: PayloadAction<Partial<DirectPrefs>>) => {
      state.directPrefs = { ...(state.directPrefs ?? initialDirectPrefs), ...action.payload };
    },
    toggleDirectProvider: (state, action: PayloadAction<DirectProviderId>) => {
      const id = action.payload;
      const current = (state.directPrefs ?? initialDirectPrefs).enabledProviders;
      const next = current.includes(id) ? current.filter((p) => p !== id) : [...current, id];
      state.directPrefs = {
        ...(state.directPrefs ?? initialDirectPrefs),
        enabledProviders: next,
      };
    },
    setPlaybackPref: (
      state,
      action: PayloadAction<{ key: keyof PlaybackPrefs; value: PlaybackPrefs[keyof PlaybackPrefs] }>
    ) => {
      state.playback = {
        ...mergePlaybackPrefs(state.playback),
        [action.payload.key]: action.payload.value,
      } as PlaybackPrefs;
    },
    setNewEpisodeAlerts: (state, action: PayloadAction<boolean>) => {
      state.newEpisodeAlerts = action.payload;
    },
    setAlarmStyleAlerts: (state, action: PayloadAction<boolean>) => {
      state.alarmStyleAlerts = action.payload;
    },
    setReminder: (state, action: PayloadAction<EpisodeReminder>) => {
      if (!state.reminders) state.reminders = {};
      state.reminders[String(action.payload.id)] = action.payload;
    },
    removeReminder: (state, action: PayloadAction<number>) => {
      if (state.reminders) delete state.reminders[String(action.payload)];
    },
    setMatureContent: (state, action: PayloadAction<boolean>) => {
      state.matureContent = action.payload;
    },
    setVaultEnabled: (state, action: PayloadAction<boolean>) => {
      state.vaultEnabled = action.payload;
    },
    setTitleLanguage: (state, action: PayloadAction<TitleLanguage>) => {
      state.titleLanguage = normalizeTitleLanguage(action.payload);
    },
    setCrashReportsEnabled: (state, action: PayloadAction<boolean>) => {
      state.crashReportsEnabled = action.payload;
    },
    setKuhiApiUrl: (state, action: PayloadAction<string>) => {
      state.kuhiApiUrl = action.payload;
    },
    setAutoDownloadPrefs: (state, action: PayloadAction<Partial<Omit<AutoDownloadPrefs, 'shows'>>>) => {
      state.autoDownload = mergeAutoDownloadPrefs({ ...mergeAutoDownloadPrefs(state.autoDownload), ...action.payload });
    },
    /** Remember a playback choice for one show (`undefined` clears that field). */
    setShowPlaybackPref: (
      state,
      action: PayloadAction<{ malId: number; patch: Partial<Record<keyof ShowPlaybackPrefs, unknown>> }>
    ) => {
      const { malId, patch } = action.payload;
      if (!(malId > 0)) return;
      if (!state.showPlayback) state.showPlayback = {};
      const key = String(malId);
      const next = patchShowPlaybackPrefs(state.showPlayback[key], patch);
      if (next) state.showPlayback[key] = next;
      else delete state.showPlayback[key];
    },
    resetShowPlaybackPrefs: (state, action: PayloadAction<number>) => {
      if (state.showPlayback) delete state.showPlayback[String(action.payload)];
    },
    /** Opt a show in / out of auto-download (scope 'selected'). */
    setAutoDownloadShow: (state, action: PayloadAction<{ malId: number; enabled: boolean }>) => {
      const cur = mergeAutoDownloadPrefs(state.autoDownload);
      const key = String(action.payload.malId);
      if (action.payload.enabled) cur.shows[key] = true;
      else delete cur.shows[key];
      state.autoDownload = cur;
    },
  },
  extraReducers: (builder) => {
    builder.addCase(REHYDRATE, (state, action) => {
      const persisted = (
        action as unknown as { payload?: { settings?: Partial<SettingsState> } }
      ).payload?.settings;
      if (!persisted) return;
      state.streamingMode = persisted.streamingMode ?? initialState.streamingMode;
      state.debridProvider = persisted.debridProvider ?? initialState.debridProvider;
      const legacyToken = persisted.realDebridApiToken ?? initialState.realDebridApiToken;
      state.realDebridApiToken = legacyToken;
      state.debridTokens = mergeDebridTokens(persisted.debridTokens, legacyToken);
      state.torrentPrefs = mergeTorrentPrefs(persisted.torrentPrefs);
      state.directPrefs = mergeDirectPrefs(persisted.directPrefs);
      state.kuhiApiUrl = persisted.kuhiApiUrl ?? initialState.kuhiApiUrl;
      state.matureContent = persisted.matureContent ?? false;
      state.vaultEnabled = persisted.vaultEnabled ?? false;
      state.titleLanguage = normalizeTitleLanguage(persisted.titleLanguage);
      state.playback = mergePlaybackPrefs(persisted.playback);
      state.newEpisodeAlerts = persisted.newEpisodeAlerts ?? false;
      state.alarmStyleAlerts = persisted.alarmStyleAlerts ?? false;
      state.reminders = persisted.reminders ?? {};
      state.crashReportsEnabled = persisted.crashReportsEnabled ?? false;
      state.autoDownload = mergeAutoDownloadPrefs(persisted.autoDownload);
      state.showPlayback = cleanShowPlaybackMap(persisted.showPlayback);
    });
  },
});

export const {
  setTheme,
  setStreamingMode,
  setDebridProvider,
  setDebridToken,
  setRealDebridApiToken,
  setTorrentPrefs,
  toggleTorrentProvider,
  setDirectPrefs,
  toggleDirectProvider,
  setKuhiApiUrl,
  setAutoDownloadPrefs,
  setAutoDownloadShow,
  setShowPlaybackPref,
  resetShowPlaybackPrefs,
  setMatureContent,
  setVaultEnabled,
  setTitleLanguage,
  setPlaybackPref,
  setNewEpisodeAlerts,
  setAlarmStyleAlerts,
  setReminder,
  removeReminder,
  setCrashReportsEnabled,
} = settingsSlice.actions;
export default settingsSlice.reducer;

let lastPlaybackInput: unknown;
let lastPlaybackOutput: PlaybackPrefs = DEFAULT_PLAYBACK_PREFS;

/** Playback prefs with defaults for missing/legacy persisted state (referentially stable). */
export function selectPlaybackPrefs(state: { settings?: { playback?: Partial<PlaybackPrefs> } }): PlaybackPrefs {
  const input = state.settings?.playback;
  if (input === lastPlaybackInput) return lastPlaybackOutput;
  lastPlaybackInput = input;
  lastPlaybackOutput = input ? mergePlaybackPrefs(input) : DEFAULT_PLAYBACK_PREFS;
  return lastPlaybackOutput;
}

let lastAutoInput: unknown;
let lastAutoOutput: AutoDownloadPrefs = DEFAULT_AUTO_DOWNLOAD_PREFS;

/** Auto-download prefs with defaults (referentially stable). */
export function selectAutoDownloadPrefs(state: {
  settings?: { autoDownload?: Partial<AutoDownloadPrefs> };
}): AutoDownloadPrefs {
  const input = state.settings?.autoDownload;
  if (input === lastAutoInput) return lastAutoOutput;
  lastAutoInput = input;
  lastAutoOutput = mergeAutoDownloadPrefs(input);
  return lastAutoOutput;
}

/** One show's raw overrides (stable reference from state; resolve with resolveShowPlayback). */
export function selectShowPlaybackOverride(
  state: { settings?: { showPlayback?: ShowPlaybackMap } },
  malId: number | null | undefined
): ShowPlaybackPrefs | undefined {
  if (!malId) return undefined;
  return state.settings?.showPlayback?.[String(malId)];
}
