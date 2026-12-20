import { createSlice, PayloadAction } from '@reduxjs/toolkit';

/** animeMalId -> set of episode numbers watched */
interface WatchHistoryState {
  byAnime: Record<string, number[]>;
  /**
   * "malId-episodeNumber" -> when the episode was first finished in the player (ms). Only
   * episodes actually watched get a timestamp (manual / bulk marks don't), so stats such as
   * streaks and weekly activity aren't inflated. Optional: older persisted state has none.
   */
  watchedAt?: Record<string, number>;
}

const initialState: WatchHistoryState = {
  byAnime: {},
  watchedAt: {},
};

export function watchedKey(malId: number | string, episodeNumber: number): string {
  return `${malId}-${episodeNumber}`;
}

const watchHistorySlice = createSlice({
  name: 'watchHistory',
  initialState,
  reducers: {
    markEpisodeWatched: (
      state,
      action: PayloadAction<{ malId: number; episodeNumber: number; at?: number }>
    ) => {
      const { malId, episodeNumber, at } = action.payload;
      const key = String(malId);
      if (!state.byAnime[key]) state.byAnime[key] = [];
      if (!state.byAnime[key].includes(episodeNumber)) {
        state.byAnime[key].push(episodeNumber);
      }
      if (typeof at === 'number' && Number.isFinite(at) && at > 0) {
        if (!state.watchedAt) state.watchedAt = {};
        const k = watchedKey(malId, episodeNumber);
        // Keep the first time it was finished (rewatches don't move it).
        if (!(state.watchedAt[k] > 0)) state.watchedAt[k] = at;
      }
    },
    unmarkEpisodeWatched: (state, action: PayloadAction<{ malId: number; episodeNumber: number }>) => {
      const { malId, episodeNumber } = action.payload;
      const key = String(malId);
      const eps = state.byAnime[key];
      if (eps) {
        const next = eps.filter((e) => e !== episodeNumber);
        if (next.length) state.byAnime[key] = next;
        else delete state.byAnime[key];
      }
      if (state.watchedAt) delete state.watchedAt[watchedKey(malId, episodeNumber)];
    },
    clearHistoryForAnime: (state, action: PayloadAction<number>) => {
      delete state.byAnime[String(action.payload)];
      if (state.watchedAt) {
        const prefix = `${action.payload}-`;
        Object.keys(state.watchedAt).forEach((k) => {
          if (k.startsWith(prefix)) delete state.watchedAt![k];
        });
      }
    },
    clearAllHistory: (state) => {
      state.byAnime = {};
      state.watchedAt = {};
    },
  },
});

export const {
  markEpisodeWatched,
  unmarkEpisodeWatched,
  clearHistoryForAnime,
  clearAllHistory,
} = watchHistorySlice.actions;
export default watchHistorySlice.reducer;
