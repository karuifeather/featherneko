import { createSelector } from 'reselect';
import { RootState } from '../store';

// Base Selectors
const selectAnimeState = (state: RootState) => state.anime || {};
const selectWatchlistItems = (state: RootState) => state.watchlist.items;
const EMPTY_HISTORY: Record<string, number[]> = {};
const selectWatchHistoryByAnime = (state: RootState) =>
  state.watchHistory?.byAnime ?? EMPTY_HISTORY;

const selectAnimeId = (_: RootState, animeId: string) => animeId;

// Memoized Selectors with Guards
export const selectAnimeDetails = createSelector(
  [selectAnimeState, selectAnimeId],
  (animeState, animeId) => animeState.animeDetails?.[animeId] || null
);

export const selectRecommendedAnime = createSelector(
  [selectAnimeState, selectAnimeId],
  (animeState, animeId) => animeState.recommendedAnime?.[animeId] || []
);

export const selectCharacters = createSelector(
  [selectAnimeState, selectAnimeId],
  (animeState, animeId) => animeState.characters?.[animeId] || []
);

export const selectLastUpdated = createSelector(
  [selectAnimeState, selectAnimeId],
  (animeState, animeId) => animeState.lastUpdated?.[animeId] || null
);

export const selectWatchlistMalIds = createSelector(
  [selectWatchlistItems],
  (items) => items.map((i) => i.malId)
);

const selectAnimeMalId = (_: RootState, animeMalId: string) => animeMalId;

export const selectWatchedEpisodeIdsForAnime = createSelector(
  [selectWatchHistoryByAnime, selectAnimeMalId],
  (byAnime, animeMalId) => byAnime[animeMalId] ?? []
);

/** malIds the user hid (private) on the watchlist; custom lists hide them too until revealed. */
export const selectHiddenMalIds = createSelector(
  [selectWatchlistItems],
  (items) => new Set((items ?? []).filter((i) => i.hidden).map((i) => i.malId))
);
