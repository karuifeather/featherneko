import { createSlice, PayloadAction } from '@reduxjs/toolkit';

export interface ContinueWatchingEntry {
  malId: number;
  anilistId?: number;
  /** Legacy/fallback display string; prefer getDisplayTitle() with the two fields below. */
  title: string;
  titleEnglish?: string;
  titleRomaji?: string;
  coverImage: string;
  episodeNumber: number;
  episodeId?: string;
  lastWatchedAt: number;
  /** Resume position in seconds for this episode */
  progressSeconds?: number;
}

interface ContinueWatchingState {
  entries: ContinueWatchingEntry[];
  maxEntries: number;
}

const initialState: ContinueWatchingState = {
  entries: [],
  maxEntries: 20,
};

const continueWatchingSlice = createSlice({
  name: 'continueWatching',
  initialState,
  reducers: {
    upsertContinueWatching: (state, action: PayloadAction<ContinueWatchingEntry>) => {
      const entry = action.payload;
      state.entries = state.entries.filter((e) => e.malId !== entry.malId);
      state.entries.unshift(entry);
      state.entries = state.entries.slice(0, state.maxEntries);
    },
    /**
     * Called when an episode completes: move the entry to `next` (progress reset),
     * or remove it when the series is finished (next === null).
     */
    advanceContinueWatching: (
      state,
      action: PayloadAction<{
        malId: number;
        next: { episodeNumber: number; episodeId?: string } | null;
      }>
    ) => {
      const { malId, next } = action.payload;
      const existing = state.entries.find((e) => e.malId === malId);
      if (!existing) return;
      if (!next) {
        state.entries = state.entries.filter((e) => e.malId !== malId);
        return;
      }
      const updated: ContinueWatchingEntry = {
        ...existing,
        episodeNumber: next.episodeNumber,
        episodeId: next.episodeId,
        progressSeconds: undefined,
        lastWatchedAt: Date.now(),
      };
      state.entries = [updated, ...state.entries.filter((e) => e.malId !== malId)];
    },
    removeContinueWatching: (state, action: PayloadAction<number>) => {
      state.entries = state.entries.filter((e) => e.malId !== action.payload);
    },
    clearContinueWatching: (state) => {
      state.entries = [];
    },
  },
});

export const {
  upsertContinueWatching,
  advanceContinueWatching,
  removeContinueWatching,
  clearContinueWatching,
} = continueWatchingSlice.actions;
export default continueWatchingSlice.reducer;
