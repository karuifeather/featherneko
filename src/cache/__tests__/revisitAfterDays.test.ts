/**
 * Product rule: content the user has already opened is not fetched again when they come back
 * a few days later (reviews, review bodies, characters, relations/recommendations, discussion
 * lists, older discussion pages, series metadata). Pull-to-refresh still forces a fetch.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as cacheService from '../cacheService';
import { setTtlJitterEnabled } from '../policyEngine';
import { cachedQuery } from '../query/cachedQuery';
import { flushIndex } from '../persistent/cacheIndex';
import { cleanupPersistentCache } from '../persistent/eviction';
import { clearRefetchGuards } from '../query/refetchGuard';
import { resetSourceHealth } from '../source/sourceHealth';
import type { CacheContext } from '../types';
import { writeVolatileSegment, isVolatileStale } from '../query/batchVolatile';

const T0 = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
let nowMs = T0;

beforeEach(async () => {
  nowMs = T0;
  jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
  await AsyncStorage.clear();
  cacheService.resetCacheStateForTests();
  clearRefetchGuards();
  resetSourceHealth();
  // Production jitter stays on, pinned to its worst case: every TTL is 0.9x its nominal value.
  setTtlJitterEnabled(true);
  jest.spyOn(Math, 'random').mockReturnValue(0);
});

afterEach(() => {
  jest.restoreAllMocks();
  setTtlJitterEnabled(false);
});

const finished: CacheContext = { animeStatus: 'FINISHED' };
const airing: CacheContext = { animeStatus: 'RELEASING' };

const CASES: Array<[label: string, ns: string, ctx: CacheContext | null]> = [
  ['reviews list (airing series)', 'ANILIST_REVIEWS', airing],
  ['review body', 'ANILIST_REVIEW_BODY', airing],
  ['characters (airing series)', 'ANILIST_CHARACTERS', airing],
  ['character page', 'ANILIST_CHARACTERS', null],
  ['recommendations / relations (airing)', 'ANILIST_RECOMMENDATIONS', airing],
  ['recommendations (finished)', 'ANILIST_RECOMMENDATIONS', finished],
  ['discussion list (MAL)', 'MAL_FORUM_LIST', null],
  ['discussion list (Jikan fallback)', 'JIKAN_FORUM_LIST', null],
  ['older discussion pages', 'MAL_FORUM_TOPIC_PAGE', null],
  ['series metadata, volatile part (finished)', 'ANIME_MEDIA_VOLATILE', finished],
  ['series metadata, stable part', 'ANIME_MEDIA_STABLE', { isStableSegment: true }],
  ['episode -> discussion map', 'EPISODE_TOPIC_MAP', null],
];

describe('reopening after 3 days (app restarted in between)', () => {
  it.each(CASES)('%s: 0 requests', async (_label, ns, ctx) => {
    const fetcher = jest.fn(async () => ({ payload: ns }));
    await cachedQuery(ns, 'k', fetcher, ctx);
    expect(fetcher).toHaveBeenCalledTimes(1);

    await flushIndex();
    cacheService.resetCacheStateForTests(); // app killed
    nowMs += 3 * DAY;
    await cleanupPersistentCache(); // launch cleanup must keep it

    expect(await cachedQuery(ns, 'k', fetcher, ctx)).toEqual({ payload: ns });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('longer horizons (worst-case jitter)', () => {
  it.each<[string, string, number]>([
    ['discussion list after 6 days', 'MAL_FORUM_LIST', 6 * DAY],
    ['reviews after 12 days', 'ANILIST_REVIEWS', 12 * DAY],
    ['home feed later the same day (20 h)', 'ANILIST_FEED', 20 * 60 * 60 * 1000],
    ['genre page after 2.5 days', 'ANILIST_GENRE_PAGE', 2.5 * DAY],
    ['finished series metadata after 25 days', 'ANIME_MEDIA_VOLATILE', 25 * DAY],
  ])('%s: 0 requests', async (_label, ns, after) => {
    const ctx = ns === 'ANIME_MEDIA_VOLATILE' ? finished : null;
    const fetcher = jest.fn(async () => ({ v: 1 }));
    await cachedQuery(ns, 'k', fetcher, ctx);
    await flushIndex();
    cacheService.resetCacheStateForTests();
    nowMs += after;
    await cleanupPersistentCache();
    await cachedQuery(ns, 'k', fetcher, ctx);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('series metadata through the real details write path', () => {
  it('finished series: volatile segment still fresh after 3 days', async () => {
    await writeVolatileSegment(21, { averageScore: 80, nextAiringEpisode: null } as never, { status: 'FINISHED' });
    await flushIndex();
    cacheService.resetCacheStateForTests();
    nowMs += 3 * DAY;
    expect(await isVolatileStale(21)).toBe(false);
  });

  it('airing series: stale just after the next episode airs (intended)', async () => {
    const airingAt = Math.floor((T0 + 2 * DAY) / 1000);
    await writeVolatileSegment(22, { nextAiringEpisode: { episode: 5, airingAt } } as never, { status: 'RELEASING' });
    nowMs += 2 * DAY + 60 * 60 * 1000;
    expect(await isVolatileStale(22)).toBe(true);
  });
});

describe('browse feeds a few days later: shown instantly from cache, refreshed in background', () => {
  it.each(['ANILIST_FEED', 'ANILIST_LIST_PAGE', 'ANILIST_GENRE_PAGE', 'ANILIST_TRENDING_SUGGEST'])(
    '%s is still on disk after 3 days',
    async (ns) => {
      const fetcher = jest.fn(async () => ({ v: 1 }));
      await cachedQuery(ns, 'k', fetcher);
      await flushIndex();
      cacheService.resetCacheStateForTests();
      nowMs += 3 * DAY;
      await cleanupPersistentCache();

      const slow = jest.fn(() => new Promise<{ v: number }>(() => {})); // never settles
      // Served from cache without waiting on the network.
      expect(await cachedQuery(ns, 'k', slow)).toEqual({ v: 1 });
    }
  );
});
