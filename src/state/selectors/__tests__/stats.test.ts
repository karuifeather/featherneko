import {
  buildRecapShareText,
  computeStreaks,
  computeWatchStats,
  DEFAULT_EPISODE_MINUTES,
  episodeMinutes,
  estimateHours,
  formatHours,
  parseDurationMinutes,
  startOfWeek,
  watchlistStatusCounts,
  weeklyBuckets,
} from '../stats';
import type { WatchlistItem } from '@/state/watchlistSlice';

/** Local time, so tests don't depend on the machine's time zone. */
const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();

const item = (malId: number, extra: Partial<WatchlistItem> = {}): WatchlistItem => ({
  malId,
  title: `Show ${malId}`,
  coverImage: '',
  addedAt: 1,
  ...extra,
});

describe('computeStreaks', () => {
  it('is zero with no watches', () => {
    expect(computeStreaks([], at(2026, 12, 20))).toEqual({ current: 0, longest: 0 });
  });

  it('counts consecutive local days, several watches a day count once', () => {
    const now = at(2026, 12, 20, 20);
    const ts = [at(2026, 12, 18, 9), at(2026, 12, 18, 22), at(2026, 12, 19), at(2026, 12, 20, 8)];
    expect(computeStreaks(ts, now)).toEqual({ current: 3, longest: 3 });
  });

  it('a streak crossing midnight counts both days', () => {
    const now = at(2026, 12, 20, 1);
    expect(computeStreaks([at(2026, 12, 19, 23, 50), at(2026, 12, 20, 0, 10)], now)).toEqual({
      current: 2,
      longest: 2,
    });
  });

  it('current streak is still alive when the last watch was yesterday', () => {
    const now = at(2026, 12, 20, 9);
    expect(computeStreaks([at(2026, 12, 18), at(2026, 12, 19)], now).current).toBe(2);
  });

  it('current streak resets after a missed day, longest is kept', () => {
    const now = at(2026, 12, 20);
    const ts = [at(2026, 12, 1), at(2026, 12, 2), at(2026, 12, 3), at(2026, 12, 4), at(2026, 12, 10), at(2026, 12, 18)];
    expect(computeStreaks(ts, now)).toEqual({ current: 0, longest: 4 });
  });

  it('a gap breaks the run', () => {
    const now = at(2026, 12, 20);
    expect(computeStreaks([at(2026, 12, 17), at(2026, 12, 19), at(2026, 12, 20)], now)).toEqual({
      current: 2,
      longest: 2,
    });
  });

  it('works across a month and year boundary', () => {
    const now = at(2027, 1, 1, 13);
    expect(computeStreaks([at(2026, 12, 30), at(2026, 12, 31), at(2027, 1, 1)], now).current).toBe(3);
  });

  it('ignores future timestamps', () => {
    expect(computeStreaks([at(2026, 12, 25)], at(2026, 12, 20))).toEqual({ current: 0, longest: 0 });
  });
});

describe('weekly bucketing', () => {
  it('weeks start on Monday at local midnight', () => {
    // 2026-12-20 is a Sunday; its week starts Monday 2026-12-14.
    expect(startOfWeek(at(2026, 12, 20, 23))).toBe(at(2026, 12, 14, 0));
    expect(startOfWeek(at(2026, 12, 21, 0, 1))).toBe(at(2026, 12, 21, 0));
  });

  it('returns `weeks` buckets oldest first, current week last', () => {
    const now = at(2026, 12, 20);
    const b = weeklyBuckets([], now, 12);
    expect(b).toHaveLength(12);
    expect(b[11].weekStart).toBe(at(2026, 12, 14, 0));
    expect(b[0].weekStart).toBe(at(2026, 9, 28, 0));
    expect(b.every((x) => x.count === 0)).toBe(true);
  });

  it('puts Sunday night and Monday morning in different weeks', () => {
    const now = at(2026, 12, 23);
    const b = weeklyBuckets([at(2026, 12, 20, 23, 30), at(2026, 12, 21, 0, 30), at(2026, 12, 22)], now, 2);
    expect(b.map((x) => x.count)).toEqual([1, 2]);
  });

  it('drops watches outside the window and in the future', () => {
    const now = at(2026, 12, 20);
    const b = weeklyBuckets([at(2026, 9, 27, 23), at(2026, 9, 28, 1), at(2026, 12, 25)], now, 12);
    expect(b[0].count).toBe(1);
    expect(b.reduce((a, x) => a + x.count, 0)).toBe(1);
  });
});

describe('hours', () => {
  it('parses Jikan durations', () => {
    expect(parseDurationMinutes('24 min per ep')).toBe(24);
    expect(parseDurationMinutes('1 hr 30 min')).toBe(90);
    expect(parseDurationMinutes('2 hr')).toBe(120);
    expect(parseDurationMinutes('30 sec per ep')).toBe(0.5);
    expect(parseDurationMinutes('Unknown')).toBeNull();
    expect(parseDurationMinutes(undefined)).toBeNull();
  });

  it('prefers the player duration, then anime details, then 24 min', () => {
    const dur = { '1-1': 1500 };
    expect(episodeMinutes(1, 1, dur, { duration: '23 min per ep' })).toBe(25);
    expect(episodeMinutes(1, 2, dur, { duration: '23 min per ep' })).toBe(23);
    expect(episodeMinutes(2, 1, dur, undefined)).toBe(DEFAULT_EPISODE_MINUTES);
    expect(episodeMinutes(2, 1, dur, { duration: 'Unknown' })).toBe(DEFAULT_EPISODE_MINUTES);
  });

  it('sums episodes', () => {
    const h = estimateHours(
      [
        ['1', 1],
        ['1', 2],
        ['2', 1],
      ],
      { '1-1': 3600 },
      { '1': { duration: '30 min per ep' } }
    );
    expect(h).toBeCloseTo(1 + 0.5 + 24 / 60);
  });

  it('formats hours', () => {
    expect(formatHours(0)).toBe('0');
    expect(formatHours(2.44)).toBe('2.4');
    expect(formatHours(1234.4)).toBe('1,234');
  });
});

describe('watchlistStatusCounts', () => {
  it('treats a missing status as plan and skips hidden items', () => {
    expect(
      watchlistStatusCounts([
        item(1),
        item(2, { status: 'watching' }),
        item(3, { status: 'completed' }),
        item(4, { status: 'completed', hidden: true }),
      ])
    ).toEqual({ watching: 1, plan: 1, on_hold: 0, completed: 1, dropped: 0 });
  });
});

describe('computeWatchStats', () => {
  const now = at(2026, 12, 20, 18);

  it('handles empty state', () => {
    const s = computeWatchStats({ byAnime: {}, now });
    expect(s.totalEpisodes).toBe(0);
    expect(s.hours).toBe(0);
    expect(s.weekly).toHaveLength(12);
    expect(s.currentStreak).toBe(0);
    expect(s.topGenres).toEqual([]);
    expect(s.recap.episodes).toBe(0);
    expect(s.recap.topShows).toEqual([]);
  });

  it('combines history, dates, details and watchlist', () => {
    const s = computeWatchStats({
      now,
      byAnime: { '1': [1, 2, 3], '2': [1], '3': [1, 2], '9': [1] },
      watchedAt: {
        '1-1': at(2025, 12, 31),
        '1-2': at(2026, 12, 19),
        '1-3': at(2026, 12, 20),
        '2-1': at(2026, 12, 20),
        '9-1': at(2026, 12, 20),
        '5-1': at(2026, 12, 20), // not in history any more: ignored
      },
      durationByKey: { '1-1': 1200 },
      animeDetails: {
        '1': { title: 'Alpha', duration: '24 min per ep', genres: [{ name: 'Action' }, { name: 'Drama' }], studios: [{ name: 'Bones' }] },
        '3': { genres: [{ name: 'Action' }], studios: [{ name: 'MAPPA' }] },
      },
      tasteEvents: { '2': { g: ['Comedy'] } },
      watchlist: [item(1, { status: 'watching', titleEnglish: 'Alpha EN' }), item(9, { hidden: true })],
    });
    expect(s.totalEpisodes).toBe(6);
    expect(s.totalShows).toBe(3);
    expect(s.datedEpisodes).toBe(4);
    expect(s.hours).toBeCloseTo((20 + 24 + 24 + 24 + 24 + 24) / 60);
    expect(s.currentStreak).toBe(2);
    expect(s.weekly[11].count).toBe(3);
    expect(s.topGenres).toEqual([
      { name: 'Action', count: 5 },
      { name: 'Drama', count: 3 },
      { name: 'Comedy', count: 1 },
    ]);
    expect(s.topStudios).toEqual([
      { name: 'Bones', count: 3 },
      { name: 'MAPPA', count: 2 },
    ]);
    expect(s.watchlistTotal).toBe(1);
    expect(s.recap.year).toBe(2026);
    expect(s.recap.episodes).toBe(3);
    expect(s.recap.shows).toBe(2);
    expect(s.recap.activeDays).toBe(2);
    expect(s.recap.topShows.map((x) => [x.malId, x.episodes])).toEqual([
      [1, 2],
      [2, 1],
    ]);
    expect(s.recap.topShows[0].source).toMatchObject({ titleEnglish: 'Alpha EN' });
  });
});

describe('buildRecapShareText', () => {
  it('summarises the year', () => {
    const text = buildRecapShareText(
      {
        year: 2026,
        episodes: 12,
        hours: 4.8,
        shows: 2,
        activeDays: 5,
        longestStreak: 3,
        topShows: [
          { malId: 1, episodes: 10, source: null },
          { malId: 2, episodes: 1, source: null },
        ],
        topGenres: [{ name: 'Action', count: 10 }],
      },
      (s) => (s.malId === 1 ? 'Alpha' : '')
    );
    expect(text).toContain('My 2026 anime recap');
    expect(text).toContain('12 episodes across 2 shows, about 4.8 hours');
    expect(text).toContain('Longest streak: 3 days');
    expect(text).toContain('1. Alpha (10 eps)');
    expect(text).toContain('2. #2 (1 ep)');
    expect(text).toContain('Top genres: Action');
  });
});
