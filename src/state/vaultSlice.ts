/**
 * Vault state: fully isolated from the main app's slices. Keyed by AniList id. Persisted via a
 * SEPARATE encrypted persist config (see src/vault/secureStorage.ts + rootReducer). Never dispatch
 * vault ids into watchlist/watchHistory/continueWatching/searchHistory/taste/episodeProgress.
 */
import { createSlice, PayloadAction } from '@reduxjs/toolkit';

export type VaultWatchStatus = 'watching' | 'plan' | 'completed' | 'dropped';

export interface VaultWatchItem {
  anilistId: number;
  title: string;
  cover: string;
  addedAt: number;
  status: VaultWatchStatus;
}

export interface VaultHistoryEntry {
  anilistId: number;
  title: string;
  cover: string;
  episodeNumber: number;
  watchedAt: number;
  /** Resume position in seconds. */
  position: number;
}

export interface VaultLike {
  anilistId: number;
  genres: string[];
  tags: string[];
  at: number;
}

export interface VaultPlaybackPrefs {
  /** Provider ids in priority order (ids not listed are appended in registry order). */
  providerOrder: string[];
  /** Provider ids the user turned off (new providers default to enabled). */
  disabledProviders: string[];
  autoNext: boolean;
}

export const DEFAULT_VAULT_PLAYBACK_PREFS: VaultPlaybackPrefs = {
  providerOrder: [],
  disabledProviders: [],
  autoNext: true,
};

export interface VaultState {
  watchlist: VaultWatchItem[];
  history: VaultHistoryEntry[];
  /** Key "anilistId-episode" -> resume seconds */
  progress: Record<string, number>;
  /** Key "anilistId-episode" -> duration seconds */
  durations: Record<string, number>;
  recentSearches: string[];
  /** Vault-only discover taste. */
  likes: VaultLike[];
  dismissed: number[];
  /** Optional (older blobs lack it): title/cover for dismissed ids, so Library can list them. */
  dismissedMeta?: Record<string, { title: string; cover: string }>;
  /** Optional: absent in blobs persisted before playback existed; read via selectVaultPlaybackPrefs. */
  playbackPrefs?: VaultPlaybackPrefs;
}

export const VAULT_HISTORY_CAP = 100;
export const VAULT_SEARCH_CAP = 10;
export const VAULT_LIKES_CAP = 200;
export const VAULT_DISMISSED_CAP = 500;

export const initialVaultState: VaultState = {
  watchlist: [],
  history: [],
  progress: {},
  durations: {},
  recentSearches: [],
  likes: [],
  dismissed: [],
};

export function vaultProgressKey(anilistId: number, episode: number): string {
  return `${anilistId}-${episode}`;
}

const slice = createSlice({
  name: 'vault',
  initialState: initialVaultState,
  reducers: {
    addToVaultWatchlist: (
      state,
      action: PayloadAction<Omit<VaultWatchItem, 'addedAt' | 'status'> & Partial<VaultWatchItem>>
    ) => {
      const p = action.payload;
      if (state.watchlist.some((i) => i.anilistId === p.anilistId)) return;
      state.watchlist.unshift({
        anilistId: p.anilistId,
        title: p.title,
        cover: p.cover,
        addedAt: p.addedAt ?? Date.now(),
        status: p.status ?? 'plan',
      });
    },
    removeFromVaultWatchlist: (state, action: PayloadAction<number>) => {
      state.watchlist = state.watchlist.filter((i) => i.anilistId !== action.payload);
    },
    setVaultWatchStatus: (
      state,
      action: PayloadAction<{ anilistId: number; status: VaultWatchStatus }>
    ) => {
      const it = state.watchlist.find((i) => i.anilistId === action.payload.anilistId);
      if (it) it.status = action.payload.status;
    },
    recordVaultProgress: (
      state,
      action: PayloadAction<{
        anilistId: number;
        title: string;
        cover: string;
        episodeNumber: number;
        position: number;
        duration?: number;
        at?: number;
      }>
    ) => {
      const p = action.payload;
      const key = vaultProgressKey(p.anilistId, p.episodeNumber);
      state.progress[key] = p.position;
      if (p.duration && p.duration > 0) state.durations[key] = p.duration;
      const entry: VaultHistoryEntry = {
        anilistId: p.anilistId,
        title: p.title,
        cover: p.cover,
        episodeNumber: p.episodeNumber,
        watchedAt: p.at ?? Date.now(),
        position: p.position,
      };
      state.history = [
        entry,
        ...state.history.filter(
          (h) => !(h.anilistId === p.anilistId && h.episodeNumber === p.episodeNumber)
        ),
      ].slice(0, VAULT_HISTORY_CAP);
    },
    removeVaultHistory: (state, action: PayloadAction<number>) => {
      state.history = state.history.filter((h) => h.anilistId !== action.payload);
    },
    clearVaultHistory: (state) => {
      state.history = [];
      state.progress = {};
      state.durations = {};
    },
    addVaultSearch: (state, action: PayloadAction<string>) => {
      const q = action.payload.trim();
      if (!q) return;
      const lower = q.toLowerCase();
      state.recentSearches = [
        q,
        ...state.recentSearches.filter((s) => s.toLowerCase() !== lower),
      ].slice(0, VAULT_SEARCH_CAP);
    },
    clearVaultSearches: (state) => {
      state.recentSearches = [];
    },
    likeVaultTitle: (
      state,
      action: PayloadAction<{ anilistId: number; genres: string[]; tags: string[]; at?: number }>
    ) => {
      const p = action.payload;
      if (state.likes.some((l) => l.anilistId === p.anilistId)) return;
      state.likes.unshift({ anilistId: p.anilistId, genres: p.genres, tags: p.tags, at: p.at ?? Date.now() });
      state.likes = state.likes.slice(0, VAULT_LIKES_CAP);
    },
    unlikeVaultTitle: (state, action: PayloadAction<number>) => {
      state.likes = state.likes.filter((l) => l.anilistId !== action.payload);
    },
    dismissVaultTitle: (
      state,
      action: PayloadAction<number | { anilistId: number; title: string; cover: string }>
    ) => {
      const p = action.payload;
      const id = typeof p === 'number' ? p : p.anilistId;
      if (state.dismissed.includes(id)) return;
      state.dismissed = [id, ...state.dismissed].slice(0, VAULT_DISMISSED_CAP);
      if (typeof p !== 'number') {
        const meta = { ...state.dismissedMeta, [String(id)]: { title: p.title, cover: p.cover } };
        for (const k of Object.keys(meta)) if (!state.dismissed.includes(Number(k))) delete meta[k];
        state.dismissedMeta = meta;
      }
    },
    undismissVaultTitle: (state, action: PayloadAction<number>) => {
      state.dismissed = state.dismissed.filter((i) => i !== action.payload);
      if (state.dismissedMeta) delete state.dismissedMeta[String(action.payload)];
    },
    setVaultPlaybackPrefs: (state, action: PayloadAction<Partial<VaultPlaybackPrefs>>) => {
      state.playbackPrefs = { ...DEFAULT_VAULT_PLAYBACK_PREFS, ...state.playbackPrefs, ...action.payload };
    },
    /** Erase everything the vault holds (also dispatched when the setting is turned off). */
    wipeVault: () => initialVaultState,
  },
});

export const {
  addToVaultWatchlist,
  removeFromVaultWatchlist,
  setVaultWatchStatus,
  recordVaultProgress,
  removeVaultHistory,
  clearVaultHistory,
  addVaultSearch,
  clearVaultSearches,
  likeVaultTitle,
  unlikeVaultTitle,
  dismissVaultTitle,
  undismissVaultTitle,
  setVaultPlaybackPrefs,
  wipeVault,
} = slice.actions;
export default slice.reducer;

/** Genre/tag affinity from likes, for vault-only discover ranking. */
export function selectVaultTasteWeights(state: { vault?: VaultState }): {
  genres: Record<string, number>;
  tags: Record<string, number>;
} {
  const genres: Record<string, number> = {};
  const tags: Record<string, number> = {};
  for (const l of state.vault?.likes ?? []) {
    for (const g of l.genres) genres[g] = (genres[g] ?? 0) + 1;
    for (const t of l.tags) tags[t] = (tags[t] ?? 0) + 1;
  }
  return { genres, tags };
}

/** Playback prefs with migration-safe defaults (older persisted blobs lack the field). */
export function selectVaultPlaybackPrefs(state: { vault?: VaultState }): VaultPlaybackPrefs {
  return { ...DEFAULT_VAULT_PLAYBACK_PREFS, ...state.vault?.playbackPrefs };
}

export interface VaultHiddenItem {
  anilistId: number;
  title: string | null;
  cover: string | null;
}

/** Dismissed titles, newest first; title/cover are null for ids dismissed before metadata was stored. */
export function selectVaultHidden(state: { vault?: VaultState }): VaultHiddenItem[] {
  const v = state.vault;
  return (v?.dismissed ?? []).map((anilistId) => {
    const m = v?.dismissedMeta?.[String(anilistId)];
    return { anilistId, title: m?.title ?? null, cover: m?.cover ?? null };
  });
}
