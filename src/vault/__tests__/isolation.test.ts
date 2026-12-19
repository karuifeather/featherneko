// RTK's ESM deps do not load under jest here; use the same minimal createSlice stand-in as vaultSlice.test.
// It routes by slice name, like real RTK (`<name>/<reducer>`).
jest.mock('@reduxjs/toolkit', () => ({
  createSlice: ({ name, initialState, reducers }: any) => {
    const actions: Record<string, any> = {};
    Object.keys(reducers).forEach((k) => {
      actions[k] = (payload?: unknown) => ({ type: `${name}/${k}`, payload });
    });
    const reducer = (state: any = initialState, action: any) => {
      const [slice, key] = String(action.type).split('/');
      if (slice !== name || !reducers[key]) return state;
      const draft = JSON.parse(JSON.stringify(state));
      const out = reducers[key](draft, action);
      return out === undefined ? draft : out;
    };
    return { actions, reducer, name };
  },
}));

import taste from '@/state/tasteSlice';
import watchlist from '@/state/watchlistSlice';
import watchHistory from '@/state/watchHistorySlice';
import continueWatching from '@/state/continueWatchingSlice';
import searchHistory from '@/state/searchHistorySlice';
import episodeProgress from '@/state/episodeProgressSlice';
import vault, {
  addToVaultWatchlist, addVaultSearch, dismissVaultTitle, undismissVaultTitle, likeVaultTitle, recordVaultProgress,
  setVaultWatchStatus, unlikeVaultTitle, wipeVault,
} from '@/state/vaultSlice';

describe('vault actions never touch main slices', () => {
  const actions = [
    addToVaultWatchlist({ anilistId: 1, title: 'A', cover: 'c' }),
    setVaultWatchStatus({ anilistId: 1, status: 'completed' }),
    recordVaultProgress({ anilistId: 1, title: 'A', cover: 'c', episodeNumber: 1, position: 10, duration: 100 }),
    addVaultSearch('query'),
    likeVaultTitle({ anilistId: 1, genres: ['G'], tags: ['T'] }),
    unlikeVaultTitle(1),
    dismissVaultTitle(2),
    dismissVaultTitle({ anilistId: 3, title: 'T', cover: 'c' }),
    undismissVaultTitle(2),
    wipeVault(),
  ];
  const slices: Record<string, (s: any, a: any) => any> = {
    taste: taste as any, watchlist: watchlist as any, watchHistory: watchHistory as any,
    continueWatching: continueWatching as any, searchHistory: searchHistory as any, episodeProgress: episodeProgress as any,
  };
  for (const [name, reducer] of Object.entries(slices)) {
    it(`${name} is returned unchanged (same reference)`, () => {
      const initial = reducer(undefined, { type: '@@INIT' });
      let s = initial;
      for (const a of actions) s = reducer(s, a);
      expect(s).toBe(initial);
    });
  }
  it('vault slice itself does change', () => {
    const s = vault(undefined, addToVaultWatchlist({ anilistId: 1, title: 'A', cover: 'c' }));
    expect(s.watchlist).toHaveLength(1);
  });
});
