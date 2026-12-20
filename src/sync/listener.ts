/**
 * Redux listener middleware that turns local watchlist / episode changes into queued pushes for
 * connected accounts, and kicks off auto-sync on launch and app foreground.
 * Lives outside the watchlist slice on purpose: reducers stay untouched.
 */
import { createListenerMiddleware, isAnyOf, type UnknownAction } from '@reduxjs/toolkit';
import { AppState } from 'react-native';
import { REHYDRATE } from 'redux-persist';
import {
  addToWatchlist,
  autoTrackWatching,
  removeFromWatchlist,
  setWatchlistStatus,
} from '@/state/watchlistSlice';
import { markEpisodeWatched, unmarkEpisodeWatched } from '@/state/watchHistorySlice';
import {
  addTombstone,
  clearTombstones,
  enqueuePush,
  resetTransient,
  stampLocal,
  type SyncState,
} from '@/state/syncSlice';
import type { WatchlistItem } from '@/state/watchlistSlice';
import { bindSyncStore, maybeAutoSync, scheduleFlushAll } from './engine';

type S = { sync?: SyncState; watchlist?: { items?: WatchlistItem[] } };

export const syncListener = createListenerMiddleware();

const anyConnected = (s: S) => Object.values(s.sync?.providers ?? {}).some((p) => p.connected);

let appStateBound = false;

syncListener.startListening({
  predicate: (action) => action.type === REHYDRATE && (action as { key?: string }).key === 'root',
  effect: (_action, api) => {
    bindSyncStore({
      getState: api.getState,
      dispatch: api.dispatch as (a: UnknownAction) => unknown,
    });
    api.dispatch(resetTransient());
    maybeAutoSync();
    if (!appStateBound) {
      appStateBound = true;
      AppState.addEventListener('change', (next) => {
        if (next === 'active') maybeAutoSync();
      });
    }
  },
});

syncListener.startListening({
  matcher: isAnyOf(addToWatchlist, autoTrackWatching, setWatchlistStatus, removeFromWatchlist, markEpisodeWatched, unmarkEpisodeWatched),
  effect: (action, api) => {
    bindSyncStore({
      getState: api.getState,
      dispatch: api.dispatch as (a: UnknownAction) => unknown,
    });
    const now = Date.now();
    const state = api.getState() as S;
    const items = state.watchlist?.items ?? [];

    if (removeFromWatchlist.match(action)) {
      const malId = action.payload;
      // Runs after the reducer: look at the pre-removal state. Hidden (private) items were never
      // synced, so removing one must not tombstone / delete a same-id entry on the remote list.
      const prev = ((api.getOriginalState() as S).watchlist?.items ?? []).find((i) => i.malId === malId);
      if (!prev || prev.hidden) return;
      api.dispatch(stampLocal({ malId, now }));
      api.dispatch(addTombstone({ malId, now }));
      if (anyConnected(state)) api.dispatch(enqueuePush({ malId, kind: 'delete', now }));
    } else {
      const malId = addToWatchlist.match(action) || autoTrackWatching.match(action)
        ? action.payload.malId
        : setWatchlistStatus.match(action)
          ? action.payload.malId
          : (action as ReturnType<typeof markEpisodeWatched | typeof unmarkEpisodeWatched>).payload.malId;
      const item = items.find((i) => i.malId === malId);
      // Only watchlist entries are synced; hidden (private) ones stay local.
      if (!item) return;
      api.dispatch(stampLocal({ malId, now }));
      if (addToWatchlist.match(action) || autoTrackWatching.match(action)) api.dispatch(clearTombstones([malId]));
      if (item.hidden || !anyConnected(state)) return;
      api.dispatch(enqueuePush({ malId, kind: 'save', now }));
    }
    // Debounced: bulk "mark watched up to N" collapses into one push per entry.
    scheduleFlushAll();
  },
});
