// Jest cannot load RTK's ESM immer build here; minimal createSlice stand-in (mutating a clone).
jest.mock('@reduxjs/toolkit', () => ({
  createSlice: ({ name, initialState, reducers }: any) => {
    const actions: Record<string, any> = {};
    Object.keys(reducers).forEach((k) => {
      actions[k] = (payload: unknown) => ({ type: `${name}/${k}`, payload });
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
import {
  computeContinueCard,
  sanitizeContinueEntries,
  filterWatchlistByStatus,
  sortWatchlist,
  WATCHLIST_STATUSES,
  pushRecentSearch,
  MAX_RECENT_SEARCHES,
  countActiveFilters,
  buildSearchVariables,
} from '../animeUi';
import reducer, {
  addRecentSearch,
  removeRecentSearch,
  clearRecentSearches,
} from '@/state/searchHistorySlice';
import watchlist, { addToWatchlist, setWatchlistStatus } from '@/state/watchlistSlice';
import {
  findActiveSegment,
  segmentLabel,
  shouldShowNextEpisode,
  countdownRemaining,
  AUTOPLAY_COUNTDOWN_SECONDS,
  NEXT_EPISODE_TAIL_SECONDS,
} from '@/components/player/playerLogic';

describe('Continue Watching card', () => {
  const entry = { episodeNumber: 3, progressSeconds: 600 };
  it('resumes mid-episode with remaining time', () => {
    const c = computeContinueCard(entry, {}, 0.9);
    expect(c.finished).toBe(false);
    expect(c.targetEp).toBe(3);
    expect(c.resumeAt).toBe(600);
    expect(c.subtitle).toBe('Ep 3 · 14m left');
  });
  it('prefers live progress info over stored progress', () => {
    const c = computeContinueCard(entry, { seconds: 300, duration: 1500 }, 0.9);
    expect(c.resumeAt).toBe(300);
    expect(c.fraction).toBeCloseTo(0.2);
  });
  it('advances to next episode when past threshold', () => {
    const c = computeContinueCard(entry, { seconds: 1400, duration: 1500 }, 0.9);
    expect(c.finished).toBe(true);
    expect(c.targetEp).toBe(4);
    expect(c.resumeAt).toBe(0);
    expect(c.subtitle).toBe('Up next · Ep 4');
  });
  it('handles no progress', () => {
    const c = computeContinueCard({ episodeNumber: 1 }, {}, 0.9);
    expect(c.fraction).toBe(0);
    expect(c.subtitle).toBe('Ep 1 · 24m left');
  });
  it('sanitizes corrupted entries', () => {
    const good = { malId: 1, title: 'A', episodeNumber: 1, coverImage: 'x' };
    const out = sanitizeContinueEntries([
      good,
      null,
      { ...good, malId: 0 },
      { ...good, malId: NaN },
      { ...good, title: '' },
      { ...good, episodeNumber: '2' },
      { ...good, coverImage: 5 },
      { ...good, malId: 2, coverImage: undefined },
    ]);
    expect(out.map((e) => e.malId)).toEqual([1, 2]);
    expect(sanitizeContinueEntries(undefined)).toEqual([]);
    expect(sanitizeContinueEntries({})).toEqual([]);
  });
});

describe('Watchlist status tabs', () => {
  const items = [
    { malId: 1, title: 'B', addedAt: 1, status: 'watching' as const },
    { malId: 2, title: 'A', addedAt: 3 },
    { malId: 3, title: 'C', addedAt: 2, status: 'completed' as const },
  ];
  it('all returns everything; missing status counts as plan', () => {
    expect(filterWatchlistByStatus(items, 'all')).toHaveLength(3);
    expect(filterWatchlistByStatus(items, 'plan').map((i) => i.malId)).toEqual([2]);
    expect(filterWatchlistByStatus(items, 'dropped')).toEqual([]);
  });
  it('tab counts sum to total', () => {
    const sum = WATCHLIST_STATUSES.reduce(
      (n, s) => n + filterWatchlistByStatus(items, s.key).length,
      0
    );
    expect(sum).toBe(items.length);
  });
  it('sorts without mutating', () => {
    expect(sortWatchlist(items, 'title').map((i) => i.title)).toEqual(['A', 'B', 'C']);
    expect(sortWatchlist(items, 'added').map((i) => i.malId)).toEqual([2, 3, 1]);
    expect(sortWatchlist(items, 'lastWatched', { 3: 99 }).map((i) => i.malId)[0]).toBe(3);
    expect(items[0].malId).toBe(1);
  });
  it('slice: default plan status, dedupe, status change moves tabs', () => {
    let s = watchlist(undefined, addToWatchlist({ malId: 9, title: 'Z', coverImage: '', addedAt: 1 }));
    s = watchlist(s, addToWatchlist({ malId: 9, title: 'Z', coverImage: '', addedAt: 2 }));
    expect(s.items).toHaveLength(1);
    expect(s.items[0].status).toBe('plan');
    s = watchlist(s, setWatchlistStatus({ malId: 9, status: 'dropped' }));
    expect(filterWatchlistByStatus(s.items, 'dropped')).toHaveLength(1);
    expect(filterWatchlistByStatus(s.items, 'plan')).toHaveLength(0);
  });
});

describe('Search recents and filters', () => {
  it('dedupes case-insensitively, trims, collapses spaces, caps', () => {
    expect(pushRecentSearch(['naruto', 'bleach'], '  NARUTO ')).toEqual(['NARUTO', 'bleach']);
    expect(pushRecentSearch(['a'], 'one   two')).toEqual(['one two', 'a']);
    expect(pushRecentSearch(['a'], '   ')).toEqual(['a']);
    const many = Array.from({ length: 15 }, (_, i) => `q${i}`);
    expect(pushRecentSearch(many, 'new')).toHaveLength(MAX_RECENT_SEARCHES);
  });
  it('slice add/remove/clear', () => {
    let s = reducer(undefined, addRecentSearch('x'));
    s = reducer(s, addRecentSearch('y'));
    expect(s.recent).toEqual(['y', 'x']);
    s = reducer(s, removeRecentSearch('y'));
    expect(s.recent).toEqual(['x']);
    expect(reducer(s, clearRecentSearches()).recent).toEqual([]);
  });
  it('counts active filters', () => {
    expect(countActiveFilters({})).toBe(0);
    expect(countActiveFilters({ year: 2020, genre: 'Action', format: null, season: '' })).toBe(2);
  });
  it('builds AniList variables', () => {
    expect(buildSearchVariables('  ', {})).toEqual({ perPage: 25, sort: ['POPULARITY_DESC'] });
    expect(
      buildSearchVariables(' naruto ', { year: 2002, season: 'FALL', format: 'TV', status: 'FINISHED', genre: 'Action' })
    ).toEqual({
      perPage: 25,
      sort: ['SEARCH_MATCH'],
      search: 'naruto',
      seasonYear: 2002,
      season: 'FALL',
      format: 'TV',
      status: 'FINISHED',
      genre: 'Action',
    });
  });
});

describe('Skip buttons and next-episode countdown', () => {
  const op = { type: 'op' as const, start: 10, end: 90 };
  const ed = { type: 'ed' as const, start: 1300, end: 1400 };
  it('skip button appears only inside a valid segment', () => {
    expect(findActiveSegment([op, ed], 9.9)).toBeNull();
    expect(findActiveSegment([op, ed], 10)).toBe(op);
    expect(findActiveSegment([op, ed], 90)).toBeNull();
    expect(findActiveSegment([{ type: 'op', start: 50, end: 50 }], 50)).toBeNull();
    expect(findActiveSegment([{ type: 'op', start: NaN, end: 50 }], 10)).toBeNull();
    expect(findActiveSegment(undefined, 5)).toBeNull();
  });
  it('labels', () => {
    expect(segmentLabel('mixed-op')).toBe('Skip Intro');
    expect(segmentLabel('mixed-ed')).toBe('Skip Outro');
    expect(segmentLabel('recap')).toBe('Skip Recap');
  });
  it('next-episode pill', () => {
    expect(shouldShowNextEpisode(false, ed, 1350, 1400)).toBe(false);
    expect(shouldShowNextEpisode(true, ed, 1350, 2000)).toBe(true);
    expect(shouldShowNextEpisode(true, null, 100, 1400)).toBe(false);
    expect(shouldShowNextEpisode(true, null, 1400 - NEXT_EPISODE_TAIL_SECONDS, 1400)).toBe(true);
    expect(shouldShowNextEpisode(true, null, 0, 10)).toBe(false);
    expect(shouldShowNextEpisode(true, null, 100, 0)).toBe(false);
  });
  it('countdown ticks 5..0 and never goes negative', () => {
    expect(countdownRemaining(0, 0)).toBe(AUTOPLAY_COUNTDOWN_SECONDS);
    expect(countdownRemaining(0, 1)).toBe(AUTOPLAY_COUNTDOWN_SECONDS);
    expect(countdownRemaining(0, 1001)).toBe(4);
    expect(countdownRemaining(0, 4999)).toBe(1);
    expect(countdownRemaining(0, 5000)).toBe(0);
    expect(countdownRemaining(0, 99999)).toBe(0);
    expect(countdownRemaining(5000, 0)).toBe(AUTOPLAY_COUNTDOWN_SECONDS);
  });
});

import cw, {
  upsertContinueWatching,
  advanceContinueWatching,
} from '@/state/continueWatchingSlice';

describe('continueWatching slice', () => {
  const e = (malId: number, ep = 1) => ({
    malId, title: `T${malId}`, coverImage: '', episodeNumber: ep, lastWatchedAt: 1,
  });
  it('upsert moves to front, dedupes, caps at 20', () => {
    let s = cw(undefined, upsertContinueWatching(e(1)));
    s = cw(s, upsertContinueWatching(e(2)));
    s = cw(s, upsertContinueWatching(e(1, 4)));
    expect(s.entries.map((x) => x.malId)).toEqual([1, 2]);
    expect(s.entries[0].episodeNumber).toBe(4);
    for (let i = 10; i < 40; i++) s = cw(s, upsertContinueWatching(e(i)));
    expect(s.entries).toHaveLength(20);
  });
  it('advance moves to next ep or removes when finished', () => {
    let s = cw(undefined, upsertContinueWatching({ ...e(1), progressSeconds: 900 }));
    s = cw(s, advanceContinueWatching({ malId: 1, next: { episodeNumber: 2 } }));
    expect(s.entries[0].episodeNumber).toBe(2);
    expect(s.entries[0].progressSeconds).toBeUndefined();
    s = cw(s, advanceContinueWatching({ malId: 1, next: null }));
    expect(s.entries).toEqual([]);
  });
});
