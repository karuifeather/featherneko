import {
  formatRemaining,
  buildWatchCta,
  filterEpisodesByWatched,
  pushRecentSearch,
  isNewEpisode,
  sortWatchlist,
  filterWatchlistByStatus,
  firstUnwatchedEpisode,
  buildSearchVariables,
  countActiveFilters,
  episodeLengthSeconds,
  formatEpisodeLength as fmtLen,
  formatRemaining as fmtRemaining,
} from '../animeUi';

describe('formatRemaining', () => {
  it('formats minutes, hours and edge cases', () => {
    expect(formatRemaining(17 * 60)).toBe('17m left');
    expect(formatRemaining(30)).toBe('<1m left');
    expect(formatRemaining(3900)).toBe('1h 5m left');
    expect(formatRemaining(3600)).toBe('1h left');
    expect(formatRemaining(0)).toBe('');
    expect(formatRemaining(null)).toBe('');
    expect(formatRemaining(NaN)).toBe('');
  });
});

describe('buildWatchCta', () => {
  it('starts at ep 1 with no history', () => {
    expect(buildWatchCta(null)).toMatchObject({ label: 'Start Ep 1', episodeNumber: 1, resumeSeconds: 0 });
  });
  it('resumes in-progress episode', () => {
    const c = buildWatchCta({ episodeNumber: 3, seconds: 400, remainingSeconds: 1020 });
    expect(c.label).toBe('Resume Ep 3 · 17m left');
    expect(c.resumeSeconds).toBe(400);
  });
  it('goes to next after completed, or rewatch at the end', () => {
    // A completed resume already points at the next episode (computeResumeInfo did the +1).
    expect(buildWatchCta({ episodeNumber: 4, isCompleted: true }, 12).label).toBe('Watch next: Ep 4');
    expect(buildWatchCta({ episodeNumber: 12, isCompleted: true }, 12).label).toBe('Watch next: Ep 12');
    expect(buildWatchCta({ episodeNumber: 13, isCompleted: true }, 12).kind).toBe('rewatch');
  });
});

describe('episode filters', () => {
  const eps = [1, 2, 3].map((n) => ({ attributes: { number: n } }));
  it('filters unwatched', () => {
    expect(filterEpisodesByWatched(eps, 'unwatched', new Set([1, 2])).map((e) => e.attributes.number)).toEqual([3]);
    expect(filterEpisodesByWatched(eps, 'all', new Set([1]))).toHaveLength(3);
  });
  it('finds first unwatched', () => {
    expect(firstUnwatchedEpisode(new Set([1, 2]), 5)).toBe(3);
    expect(firstUnwatchedEpisode(new Set([1, 2]), 2)).toBeNull();
  });
});

describe('pushRecentSearch', () => {
  it('dedupes case-insensitively, trims, caps', () => {
    expect(pushRecentSearch(['Naruto', 'Bleach'], '  naruto ')).toEqual(['naruto', 'Bleach']);
    expect(pushRecentSearch(['a'], '   ')).toEqual(['a']);
    expect(pushRecentSearch(['a', 'b', 'c'], 'd', 3)).toEqual(['d', 'a', 'b']);
  });
});

describe('isNewEpisode', () => {
  it('requires releasing and airing within a week', () => {
    expect(isNewEpisode('RELEASING', { airingAt: 1000 + 3600, episode: 5 }, 1000)).toBe(true);
    expect(isNewEpisode('RELEASING', { airingAt: 1000 + 30 * 86400, episode: 5 }, 1000)).toBe(false);
    expect(isNewEpisode('FINISHED', { airingAt: 2000, episode: 5 }, 1000)).toBe(false);
    expect(isNewEpisode('RELEASING', { airingAt: 2000, episode: 1 }, 1000)).toBe(false);
    expect(isNewEpisode('RELEASING', null)).toBe(false);
  });
});

describe('watchlist sort/filter', () => {
  const items = [
    { malId: 1, title: 'B', addedAt: 1 },
    { malId: 2, title: 'A', addedAt: 3, status: 'watching' as const },
    { malId: 3, title: 'C', addedAt: 2, status: 'completed' as const },
  ];
  it('sorts', () => {
    expect(sortWatchlist(items, 'added').map((i) => i.malId)).toEqual([2, 3, 1]);
    expect(sortWatchlist(items, 'title').map((i) => i.malId)).toEqual([2, 1, 3]);
    expect(sortWatchlist(items, 'lastWatched', { 1: 50, 3: 10 }).map((i) => i.malId)).toEqual([1, 3, 2]);
  });
  it('filters, defaulting to plan', () => {
    expect(filterWatchlistByStatus(items, 'plan').map((i) => i.malId)).toEqual([1]);
    expect(filterWatchlistByStatus(items, 'all')).toHaveLength(3);
  });
});

describe('search variables', () => {
  it('omits unset filters and picks sort', () => {
    expect(buildSearchVariables(' naruto ', {})).toEqual({ perPage: 25, sort: ['SEARCH_MATCH'], search: 'naruto' });
    expect(buildSearchVariables('', { year: 2020, genre: 'Action' })).toEqual({
      perPage: 25,
      sort: ['POPULARITY_DESC'],
      seasonYear: 2020,
      genre: 'Action',
    });
  });
  it('counts active filters', () => {
    expect(countActiveFilters({ year: 2020, format: 'TV', season: null })).toBe(2);
  });
});

describe('episodeLengthSeconds (list / button / player agree)', () => {
  it('prefers the duration known from playback over the Kitsu length', () => {
    expect(episodeLengthSeconds(24, 1559)).toBe(1559);
    expect(episodeLengthSeconds(24, 0)).toBe(1440);
    expect(episodeLengthSeconds(null, undefined)).toBeNull();
  });
  it('list length and "left" round the same way', () => {
    const len = episodeLengthSeconds(24, 1559)!; // player shows 25:59
    expect(fmtLen(len / 60)).toBe('26m');
    expect(fmtRemaining(len - 10)).toBe('26m left');
    expect(fmtRemaining(len - 59)).toBe('25m left');
  });
});
