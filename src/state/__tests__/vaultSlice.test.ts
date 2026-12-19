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
      const out = reducers[key](draft, action);
      return out === undefined ? draft : out;
    };
    return { actions, reducer };
  },
}));

import reducer, {
  addToVaultWatchlist, addVaultSearch, dismissVaultTitle, initialVaultState, likeVaultTitle,
  recordVaultProgress, selectVaultTasteWeights, VAULT_HISTORY_CAP, VAULT_SEARCH_CAP, wipeVault,
  vaultProgressKey,
} from '../vaultSlice';

const run = (...actions: any[]) => actions.reduce((s, a) => reducer(s, a), initialVaultState);

describe('vaultSlice', () => {
  it('watchlist is keyed by anilist id and dedupes', () => {
    const s = run(
      addToVaultWatchlist({ anilistId: 1, title: 'A', cover: 'c' }),
      addToVaultWatchlist({ anilistId: 1, title: 'A', cover: 'c' })
    );
    expect(s.watchlist).toHaveLength(1);
    expect(s.watchlist[0].status).toBe('plan');
  });

  it('records progress + history (deduped, capped)', () => {
    let s = run(recordVaultProgress({ anilistId: 1, title: 'A', cover: '', episodeNumber: 2, position: 30, duration: 100 }));
    expect(s.progress[vaultProgressKey(1, 2)]).toBe(30);
    expect(s.durations['1-2']).toBe(100);
    s = reducer(s, recordVaultProgress({ anilistId: 1, title: 'A', cover: '', episodeNumber: 2, position: 60 }));
    expect(s.history).toHaveLength(1);
    for (let i = 0; i < VAULT_HISTORY_CAP + 10; i++) {
      s = reducer(s, recordVaultProgress({ anilistId: 100 + i, title: 'x', cover: '', episodeNumber: 1, position: 1 }));
    }
    expect(s.history).toHaveLength(VAULT_HISTORY_CAP);
  });

  it('caps and dedupes recent searches', () => {
    let s = initialVaultState;
    for (let i = 0; i < VAULT_SEARCH_CAP + 5; i++) s = reducer(s, addVaultSearch(`q${i}`));
    s = reducer(s, addVaultSearch('Q14'));
    expect(s.recentSearches).toHaveLength(VAULT_SEARCH_CAP);
    expect(s.recentSearches[0]).toBe('Q14');
    expect(s.recentSearches.filter((q) => q.toLowerCase() === 'q14')).toHaveLength(1);
  });

  it('computes taste weights from likes and dismisses once', () => {
    const s = run(
      likeVaultTitle({ anilistId: 1, genres: ['X', 'Y'], tags: ['t'] }),
      likeVaultTitle({ anilistId: 2, genres: ['X'], tags: [] }),
      dismissVaultTitle(9),
      dismissVaultTitle(9)
    );
    expect(selectVaultTasteWeights({ vault: s }).genres).toEqual({ X: 2, Y: 1 });
    expect(s.dismissed).toEqual([9]);
  });

  it('wipeVault resets everything', () => {
    const s = run(
      addToVaultWatchlist({ anilistId: 1, title: 'A', cover: '' }),
      addVaultSearch('z'),
      likeVaultTitle({ anilistId: 1, genres: [], tags: [] }),
      wipeVault()
    );
    expect(s).toEqual(initialVaultState);
  });

  it('ignores actions meant for other slices (isolation)', () => {
    expect(reducer(initialVaultState, { type: 'watchlist/addToWatchlist', payload: { malId: 1 } })).toBe(initialVaultState);
  });
});

describe('undismiss / hidden', () => {
  const { undismissVaultTitle, selectVaultHidden, dismissVaultTitle: dis } = require('../vaultSlice');
  it('stores meta, restores, and tolerates legacy blobs', () => {
    let s = reducer(undefined, dis({ anilistId: 5, title: 'T', cover: 'c' }));
    s = reducer(s, dis(6));
    expect(selectVaultHidden({ vault: s })).toEqual([
      { anilistId: 6, title: null, cover: null },
      { anilistId: 5, title: 'T', cover: 'c' },
    ]);
    s = reducer(s, undismissVaultTitle(5));
    expect(s.dismissed).toEqual([6]);
    expect(s.dismissedMeta).toEqual({});
    expect(selectVaultHidden({ vault: { ...s, dismissedMeta: undefined } })).toHaveLength(1);
  });
});
