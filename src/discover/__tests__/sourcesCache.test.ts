/**
 * Discover never re-downloads what it (or the rest of the app) already has:
 * per-seed recommendations, per-series cards, and the shared series record.
 */

jest.mock('@/cache/anilistGraphql', () => ({ anilistGraphql: jest.fn() }));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { anilistGraphql } from '@/cache/anilistGraphql';
import * as cacheService from '@/cache/cacheService';
import { setTtlJitterEnabled } from '@/cache/policyEngine';
import { resetSourceHealth } from '@/cache/source/sourceHealth';
import { getAnimeMedia, setAnimeMedia } from '@/cache/animeMediaCache';
import { getCacheMetricsSnapshot, resetSessionMetrics } from '@/cache/metrics';
import { fetchCardsByIds, fetchPoolPage, fetchSeedRecs } from '../sources';

const gql = anilistGraphql as jest.Mock;
const T0 = 1_800_000_000_000;
const DAY = 24 * 3600 * 1000;
let nowMs = T0;
const flush = async (n = 20) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

const media = (malId: number, over: Record<string, unknown> = {}) => ({
  id: malId + 1000,
  idMal: malId,
  title: { english: `Show ${malId}`, romaji: `Sho ${malId}` },
  coverImage: { large: `c${malId}` },
  genres: ['Drama'],
  tags: [],
  averageScore: 70,
  popularity: 100,
  format: 'TV',
  status: 'FINISHED',
  episodes: 12,
  seasonYear: 2020,
  description: 'short card synopsis',
  ...over,
});

/** SEED_RECS response: each seed recommends seed*100+1 and seed*100+2. */
function seedResponse(ids: number[]) {
  return {
    data: {
      Page: {
        media: ids.map((id) => ({
          idMal: id,
          title: { english: `Seed ${id}` },
          recommendations: { nodes: [1, 2].map((k) => ({ rating: 10, mediaRecommendation: media(id * 100 + k) })) },
        })),
      },
    },
  };
}

beforeEach(async () => {
  nowMs = T0;
  jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
  await AsyncStorage.clear();
  cacheService.resetCacheStateForTests();
  resetSourceHealth();
  setTtlJitterEnabled(false);
  gql.mockReset();
  gql.mockImplementation(async (_q: string, vars: { ids?: number[] }) => seedResponse(vars?.ids ?? []));
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('seed recommendations are cached per seed', () => {
  it('a new seed combination only requests the seeds it has not seen', async () => {
    expect(await fetchSeedRecs([1, 2, 3], false)).toHaveLength(6);
    expect(gql).toHaveBeenCalledTimes(1);

    const c = await fetchSeedRecs([2, 3, 4], false);
    expect(c).toHaveLength(6);
    expect(gql).toHaveBeenCalledTimes(2);
    expect(gql.mock.calls[1][1]).toEqual({ ids: [4] });

    await fetchSeedRecs([4, 1], false);
    expect(gql).toHaveBeenCalledTimes(2);
  });

  it('remembers a seed AniList returns nothing for', async () => {
    gql.mockImplementation(async () => seedResponse([]));
    expect(await fetchSeedRecs([9], false)).toEqual([]);
    await fetchSeedRecs([9], false);
    expect(gql).toHaveBeenCalledTimes(1);
  });

  it('past 7 days: served at once, refreshed in one background request', async () => {
    await fetchSeedRecs([1, 2], false);
    nowMs += 8 * DAY;
    cacheService.resetCacheStateForTests();
    expect(await fetchSeedRecs([1, 2], false)).toHaveLength(4);
    await flush();
    expect(gql).toHaveBeenCalledTimes(2);
    expect(gql.mock.calls[1][1]).toEqual({ ids: [1, 2] });
  });
});

describe('library cards are cached per series and filled by every Discover response', () => {
  it('cards already seen in a pool page cost no request; only unseen ids are fetched', async () => {
    gql.mockImplementation(async () => ({ data: { Page: { pageInfo: { hasNextPage: false }, media: [media(11), media(12)] } } }));
    await fetchPoolPage({ page: 1, sort: 'SCORE_DESC' }, false);
    await flush();
    expect(gql).toHaveBeenCalledTimes(1);

    gql.mockImplementation(async (_q: string, vars: { ids: number[] }) => ({
      data: { Page: { media: vars.ids.map((id) => media(id)) } },
    }));
    const cards = await fetchCardsByIds([11, 12, 13], false);
    expect(cards.map((c) => c.malId)).toEqual([11, 12, 13]);
    expect(gql).toHaveBeenCalledTimes(2);
    expect(gql.mock.calls[1][1]).toEqual({ ids: [13] });

    await fetchCardsByIds([13, 12], false);
    expect(gql).toHaveBeenCalledTimes(2);
  });

  it('ids AniList will not return are not asked for again', async () => {
    gql.mockImplementation(async () => ({ data: { Page: { media: [] } } }));
    expect(await fetchCardsByIds([77], false)).toEqual([]);
    expect(await fetchCardsByIds([77], false)).toEqual([]);
    expect(gql).toHaveBeenCalledTimes(1);
  });
});

describe('Discover cards and the shared series record', () => {
  it('a card fills the record for a series never opened (details renders at once)', async () => {
    await fetchSeedRecs([5], false);
    await flush();
    const m = await getAnimeMedia(501);
    expect(m?.title?.english).toBe('Show 501');
    expect((m as { coverImage?: { large?: string } })?.coverImage?.large).toBe('c501');
  });

  it('a card never overrides data the details screen fetched', async () => {
    await setAnimeMedia(601, {
      idMal: 601,
      title: { english: 'Full title', romaji: 'r' },
      description: 'the full, untrimmed synopsis from details',
      genres: ['Drama', 'Romance'],
      reviews: { pageInfo: { total: 3 } },
      recommendations: { pageInfo: { total: 5 } },
      status: 'FINISHED',
      averageScore: 88,
    } as never);
    await fetchSeedRecs([6], false);
    await flush();
    const m = await getAnimeMedia(601);
    expect(m?.description).toBe('the full, untrimmed synopsis from details');
    expect(m?.genres).toEqual(['Drama', 'Romance']);
    expect(m?.averageScore).toBe(88);
    expect(m?.reviews?.pageInfo?.total).toBe(3);
  });
});

const ns0 = () =>
  (getCacheMetricsSnapshot() as unknown as { namespaces: Record<string, Record<string, number>> }).namespaces;

describe('housekeeping', () => {
  it('a card Discover already stored causes no rewrite of the series record', async () => {
    await fetchSeedRecs([5], false);
    await flush();
    const spy = jest.spyOn(cacheService, 'setMany');
    nowMs += 8 * 24 * 3600 * 1000; // seed stale -> background refresh returns the same cards
    cacheService.resetCacheStateForTests();
    await fetchSeedRecs([5], false);
    await flush();
    const mediaWrites = spy.mock.calls.flatMap((c) => c[0]).filter((it) => it.namespace.startsWith('ANIME_MEDIA'));
    expect(mediaWrites).toEqual([]);
  });

  it('merge-before-write reads are not counted as cache hits or misses', async () => {
    gql.mockImplementation(async () => ({ data: { Page: { pageInfo: { hasNextPage: false }, media: [media(21), media(22)] } } }));
    await fetchPoolPage({ page: 1, sort: 'SCORE_DESC' }, false); // records 21, 22
    await flush();
    resetSessionMetrics();
    await fetchPoolPage({ page: 2, sort: 'SCORE_DESC' }, false); // same cards again: merge reads hit
    await flush();
    expect(ns0().ANIME_MEDIA_STABLE?.writes ?? 0).toBe(0); // nothing new: no rewrite
    await flush();
    const ns = ns0();
    expect(ns.DISCOVER_POOL_PAGE).toBeDefined(); // sanity: metrics are recorded in this test
    const stableNs = ns.ANIME_MEDIA_STABLE ?? {};
    for (const [k, v] of Object.entries(stableNs)) if (/hit|miss/i.test(k)) expect([k, v]).toEqual([k, 0]);
  });

});
