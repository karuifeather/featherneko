jest.mock('@reduxjs/toolkit', () => ({
  createSlice: ({ name, initialState, reducers }: any) => {
    const actions: Record<string, any> = {};
    Object.keys(reducers).forEach((k) => {
      actions[k] = (payload?: unknown) => ({ type: `${name}/${k}`, payload });
    });
    const reducer = (state: any = initialState, action: any) => {
      const key = String(action.type).split('/')[1];
      if (!reducers[key]) return state;
      const draft = JSON.parse(JSON.stringify(state));
      reducers[key](draft, action);
      return draft;
    };
    return { actions, reducer };
  },
}));

import reducer, {
  addToWatchlist,
  autoTrackWatching,
  needsAutoTrack,
  removeFromWatchlist,
  setWatchlistHidden,
  setWatchlistStatus,
} from '../watchlistSlice';

const item = { malId: 1, title: 'T', coverImage: '', addedAt: 1 };

describe('watchlist hidden flag', () => {
  it('hides and unhides an item without losing it', () => {
    let s = reducer(undefined, addToWatchlist(item));
    s = reducer(s, setWatchlistHidden({ malId: 1, hidden: true }));
    expect(s.items[0].hidden).toBe(true);
    s = reducer(s, setWatchlistHidden({ malId: 1, hidden: false }));
    expect(s.items[0].hidden).toBeUndefined();
    expect(s.items).toHaveLength(1);
  });

  it('ignores unknown ids', () => {
    const s = reducer(undefined, setWatchlistHidden({ malId: 99, hidden: true }));
    expect(s.items).toEqual([]);
  });
});

describe('auto-track watching', () => {
  it('adds an unknown series as watching', () => {
    const s = reducer(undefined, autoTrackWatching(item));
    expect(s.items).toHaveLength(1);
    expect(s.items[0].status).toBe('watching');
  });

  it('promotes plan to watching but keeps other statuses', () => {
    let s = reducer(undefined, addToWatchlist(item));
    s = reducer(s, autoTrackWatching(item));
    expect(s.items[0].status).toBe('watching');
    for (const st of ['completed', 'dropped'] as const) {
      s = reducer(s, setWatchlistStatus({ malId: 1, status: st }));
      s = reducer(s, autoTrackWatching(item));
      expect(s.items[0].status).toBe(st);
    }
  });

  it('does not re-add a removed series until it is explicitly added again', () => {
    let s = reducer(undefined, addToWatchlist(item));
    s = reducer(s, removeFromWatchlist(1));
    expect(needsAutoTrack(s, 1)).toBe(false);
    s = reducer(s, autoTrackWatching(item));
    expect(s.items).toEqual([]);
    s = reducer(s, addToWatchlist(item));
    expect(s.items).toHaveLength(1);
    expect(needsAutoTrack(s, 1)).toBe(true);
  });

  it('needsAutoTrack is false for already-watching series', () => {
    const s = reducer(undefined, autoTrackWatching(item));
    expect(needsAutoTrack(s, 1)).toBe(false);
    expect(needsAutoTrack(s, 2)).toBe(true);
    expect(needsAutoTrack(undefined, 2)).toBe(true);
  });

  it('resuming playback of an on-hold series moves it to Watching', () => {
    let s = reducer(undefined, addToWatchlist(item));
    s = reducer(s, setWatchlistStatus({ malId: 1, status: 'on_hold' }));
    expect(needsAutoTrack(s, 1)).toBe(true);
    s = reducer(s, autoTrackWatching(item));
    expect(s.items[0].status).toBe('watching');
    s = reducer(s, setWatchlistStatus({ malId: 1, status: 'dropped' }));
    expect(needsAutoTrack(s, 1)).toBe(false);
  });
});
