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
  clearAllHistory,
  clearHistoryForAnime,
  markEpisodeWatched,
  unmarkEpisodeWatched,
} from '../watchHistorySlice';

const init = () => reducer(undefined, { type: '@@init' });

describe('watchHistorySlice', () => {
  it('records a watch date only when `at` is given, and keeps the first one', () => {
    let s = reducer(init(), markEpisodeWatched({ malId: 1, episodeNumber: 1 }));
    expect(s.byAnime['1']).toEqual([1]);
    expect(s.watchedAt).toEqual({});
    s = reducer(s, markEpisodeWatched({ malId: 1, episodeNumber: 2, at: 100 }));
    s = reducer(s, markEpisodeWatched({ malId: 1, episodeNumber: 2, at: 200 }));
    expect(s.byAnime['1']).toEqual([1, 2]);
    expect(s.watchedAt).toEqual({ '1-2': 100 });
  });

  it('works on persisted state without watchedAt', () => {
    const s = reducer({ byAnime: { '1': [1] } }, markEpisodeWatched({ malId: 1, episodeNumber: 2, at: 5 }));
    expect(s.watchedAt).toEqual({ '1-2': 5 });
  });

  it('unmarks one episode and its date without touching the others', () => {
    let s = reducer(init(), markEpisodeWatched({ malId: 1, episodeNumber: 1, at: 10 }));
    s = reducer(s, markEpisodeWatched({ malId: 1, episodeNumber: 2, at: 20 }));
    s = reducer(s, unmarkEpisodeWatched({ malId: 1, episodeNumber: 2 }));
    expect(s.byAnime['1']).toEqual([1]);
    expect(s.watchedAt).toEqual({ '1-1': 10 });
    s = reducer(s, unmarkEpisodeWatched({ malId: 1, episodeNumber: 1 }));
    expect(s.byAnime['1']).toBeUndefined();
  });

  it('clearing drops dates too', () => {
    let s = reducer(init(), markEpisodeWatched({ malId: 1, episodeNumber: 1, at: 10 }));
    s = reducer(s, markEpisodeWatched({ malId: 12, episodeNumber: 1, at: 10 }));
    s = reducer(s, clearHistoryForAnime(1));
    expect(s.watchedAt).toEqual({ '12-1': 10 });
    s = reducer(s, clearAllHistory());
    expect(s).toEqual({ byAnime: {}, watchedAt: {} });
  });
});
