import { createSlice, PayloadAction } from '@reduxjs/toolkit';

export type WatchlistStatus = 'watching' | 'plan' | 'on_hold' | 'completed' | 'dropped';

export interface WatchlistItem {
  malId: number;
  anilistId?: number;
  /** Legacy/fallback display string; prefer getDisplayTitle() with the two fields below. */
  title: string;
  titleEnglish?: string;
  titleRomaji?: string;
  coverImage: string;
  addedAt: number;
  /** Optional for backward compat with persisted items; treat missing as 'plan'. */
  status?: WatchlistStatus;
  /**
   * Private: hidden from the watchlist, Home "continue watching" and counts until the user
   * reveals hidden items. Hidden items still count toward Discover taste.
   */
  hidden?: boolean;
}

interface WatchlistState {
  items: WatchlistItem[];
  /**
   * malIds the user removed on purpose (value: when). Auto-tracking never re-adds these; an
   * explicit add clears the mark. Optional for backward compat with persisted state.
   */
  dismissed?: Record<string, number>;
}

const isResumable = (s: WatchlistStatus | undefined) => (s ?? 'plan') === 'plan' || s === 'on_hold';

/**
 * Pure: should watching `malId` past the threshold touch the watchlist? True when the series is
 * absent and not dismissed (add as Watching), or present as 'plan' / 'on_hold' (resuming playback promotes to Watching).
 */
export function needsAutoTrack(
  state: { items?: WatchlistItem[]; dismissed?: Record<string, number> } | undefined,
  malId: number
): boolean {
  const item = state?.items?.find((i) => i.malId === malId);
  if (item) return isResumable(item.status);
  return !state?.dismissed?.[String(malId)];
}

const initialState: WatchlistState = {
  items: [],
};

const watchlistSlice = createSlice({
  name: 'watchlist',
  initialState,
  reducers: {
    addToWatchlist: (state, action: PayloadAction<WatchlistItem>) => {
      if (state.items.some((i) => i.malId === action.payload.malId)) return;
      if (state.dismissed) delete state.dismissed[String(action.payload.malId)];
      state.items.unshift({ ...action.payload, status: action.payload.status ?? 'plan' });
    },
    /**
     * The user watched past the threshold: add as Watching, or promote plan/on hold -> Watching. Never
     * overrides other statuses and never re-adds a series the user removed.
     */
    autoTrackWatching: (state, action: PayloadAction<WatchlistItem>) => {
      const existing = state.items.find((i) => i.malId === action.payload.malId);
      if (existing) {
        if (isResumable(existing.status)) existing.status = 'watching';
        return;
      }
      if (state.dismissed?.[String(action.payload.malId)]) return;
      state.items.unshift({ ...action.payload, status: 'watching' });
    },
    removeFromWatchlist: (state, action: PayloadAction<number>) => {
      if (!state.dismissed) state.dismissed = {};
      state.dismissed[String(action.payload)] = Date.now();
      state.items = state.items.filter((i) => i.malId !== action.payload);
    },
    setWatchlistStatus: (
      state,
      action: PayloadAction<{ malId: number; status: WatchlistStatus }>
    ) => {
      const item = state.items.find((i) => i.malId === action.payload.malId);
      if (item) item.status = action.payload.status;
    },
    setWatchlistHidden: (state, action: PayloadAction<{ malId: number; hidden: boolean }>) => {
      const item = state.items.find((i) => i.malId === action.payload.malId);
      if (item) item.hidden = action.payload.hidden || undefined;
    },
    clearWatchlist: (state) => {
      state.items = [];
    },
  },
});

export const {
  addToWatchlist,
  autoTrackWatching,
  removeFromWatchlist,
  setWatchlistStatus,
  setWatchlistHidden,
  clearWatchlist,
} = watchlistSlice.actions;
export default watchlistSlice.reducer;
