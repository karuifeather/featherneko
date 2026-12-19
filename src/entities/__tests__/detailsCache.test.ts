/**
 * Details / volatile batching / episode pages with a mocked network (request counting).
 */

import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as cacheService from '@/cache/cacheService';
import { setTtlJitterEnabled } from '@/cache/policyEngine';
import { clearRefetchGuards } from '@/cache/query/refetchGuard';
import { subscribe } from '@/cache/query/subscribe';
import { resetSourceHealth } from '@/cache/source/sourceHealth';
import { resetSourceBudgets } from '@/cache/source/sourceBudget';
import { getAnimeMedia } from '@/cache';
import { setAnimeMediaMany } from '@/cache/animeMediaCache';
import {
  BATCH_MAX_IDS,
  VOLATILE_NS,
  configureVolatileBatch,
  requestVolatileRefresh,
  resetVolatileBatchForTests,
  volatileKey,
  volatileExpiryFor,
} from '@/cache/query/batchVolatile';
import { loadAnimeDetails } from '@/entities/animeDetails';
import { getEpisodeByNumber, queryEpisodePage, EPISODES_PAGE_NS } from '@/entities/kitsuEpisodePages';

jest.mock('axios', () => ({ __esModule: true, default: { request: jest.fn(), create: jest.fn() } }));

const request = axios.request as jest.Mock;

const T0 = 1_800_000_000_000;
const HOUR = 3600 * 1000;
let nowMs = T0;
const advance = (ms: number) => {
  nowMs += ms;
};
const flush = async (n = 20) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

function detailsMedia(malId: number, over: Record<string, unknown> = {}) {
  return {
    id: malId + 1000,
    idMal: malId,
    title: { english: `A${malId}`, romaji: `R${malId}` },
    genres: ['x'],
    coverImage: { large: 'c' },
    status: 'RELEASING',
    format: 'TV',
    episodes: 12,
    averageScore: 70,
    startDate: { day: 1, month: 1, year: 2026 },
    nextAiringEpisode: { episode: 3, airingAt: Math.floor(nowMs / 1000) + 3 * 3600, timeUntilAiring: 3 * 3600 },
    reviews: { pageInfo: { total: 4 } },
    recommendations: {
      pageInfo: { total: 2 },
      nodes: [
        { mediaRecommendation: { idMal: 5, title: { english: 'r', romaji: 'r' }, coverImage: { large: 'u' } } },
      ],
    },
    ...over,
  };
}

const gql = (media: unknown[]) => ({ status: 200, data: { data: { Page: { media } } }, headers: {} });

beforeEach(async () => {
  nowMs = T0;
  jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
  await AsyncStorage.clear();
  cacheService.resetCacheStateForTests();
  clearRefetchGuards();
  resetSourceHealth();
  resetSourceBudgets();
  resetVolatileBatchForTests();
  configureVolatileBatch({ windowMs: 10 });
  setTtlJitterEnabled(false);
  request.mockReset();
});

afterEach(() => {
  jest.restoreAllMocks();
});
afterAll(() => resetSourceBudgets());

describe('details loading', () => {
  it('miss = 1 request, seeds recommendations; remount within soft TTL = 0 requests', async () => {
    request.mockResolvedValueOnce(gql([detailsMedia(1)]));
    const m = await loadAnimeDetails(1);
    expect(m?.idMal).toBe(1);
    expect(request).toHaveBeenCalledTimes(1);
    const recs = await cacheService.get('ANILIST_RECOMMENDATIONS', '1');
    expect((recs.data as unknown[]).length).toBe(1);
    // nodes must not leak into the immutable stable segment
    expect((m as { recommendations?: { nodes?: unknown } }).recommendations?.nodes).toBeUndefined();

    advance(30 * 60 * 1000); // before the airing grace expiry (3 h + 30 min)
    cacheService.resetCacheStateForTests(); // simulate remount after restart
    const again = await loadAnimeDetails(1);
    await flush();
    expect(again?.idMal).toBe(1);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('stale volatile = 1 background request, cached data returned at once, subscriber updated', async () => {
    request.mockResolvedValueOnce(gql([detailsMedia(1)]));
    await loadAnimeDetails(1);
    request.mockClear();

    advance(4 * HOUR); // past airingAt + 30 min grace
    const changed = new Promise<unknown>((resolve) => subscribe(VOLATILE_NS, volatileKey(1), (d) => resolve(d)));
    request.mockResolvedValueOnce(
      gql([
        {
          idMal: 1,
          status: 'RELEASING',
          episodes: 12,
          averageScore: 81,
          nextAiringEpisode: { episode: 4, airingAt: Math.floor(nowMs / 1000) + 7 * 24 * 3600, timeUntilAiring: 1 },
        },
      ])
    );
    const t = await loadAnimeDetails(1);
    expect(t?.averageScore).toBe(70); // instant: cached copy
    const pushed = (await changed) as { averageScore?: number };
    expect(pushed.averageScore).toBe(81);
    expect(request).toHaveBeenCalledTimes(1);
    const body = request.mock.calls[0][0].data;
    expect(JSON.stringify(body)).toContain('idMal_in');
    expect(JSON.stringify(body)).not.toContain('description');
    expect((await getAnimeMedia(1))?.averageScore).toBe(81);

    // fresh again until the new airingAt: no further request
    request.mockClear();
    await loadAnimeDetails(1);
    await flush();
    expect(request).not.toHaveBeenCalled();
  });

  it('status change in the batch result updates the stable segment', async () => {
    request.mockResolvedValueOnce(gql([detailsMedia(2, { status: 'RELEASING' })]));
    await loadAnimeDetails(2);
    request.mockResolvedValueOnce(
      gql([{ idMal: 2, status: 'FINISHED', episodes: 12, nextAiringEpisode: null, averageScore: 75 }])
    );
    await requestVolatileRefresh(2);
    const m = await getAnimeMedia(2);
    expect(m?.status).toBe('FINISHED');
    expect(m?.nextAiringEpisode).toBeNull();
  });
});

describe('batchVolatile', () => {
  it('merges N ids requested in the window into ONE request (background priority)', async () => {
    request.mockResolvedValueOnce(
      gql([1, 2, 3, 4, 5].map((id) => ({ idMal: id, status: 'FINISHED', episodes: 12, averageScore: 60 + id })))
    );
    await Promise.all([1, 2, 3, 4, 5].map((id) => requestVolatileRefresh(id)));
    expect(request).toHaveBeenCalledTimes(1);
    const payload = request.mock.calls[0][0].data;
    expect(payload.variables.ids).toEqual([1, 2, 3, 4, 5]);
    expect(payload.query).toContain('Page(perPage: $perPage)');
  });

  it('dedupes the same id and splits more than 25 ids into chunks', async () => {
    request.mockResolvedValue(gql([]));
    const ids = Array.from({ length: BATCH_MAX_IDS + 5 }, (_, i) => i + 1);
    await Promise.all([...ids, 1, 1].map((id) => requestVolatileRefresh(id)));
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0][0].data.variables.ids).toHaveLength(BATCH_MAX_IDS);
    expect(request.mock.calls[1][0].data.variables.ids).toHaveLength(5);
  });

  it('data-driven expiry: airing, not-yet-released start date, finished falls back to TTL', () => {
    const airingAt = Math.floor(T0 / 1000) + 2 * 3600;
    expect(volatileExpiryFor({ status: 'RELEASING' })({ nextAiringEpisode: { airingAt } }, null, T0)?.softExpiresAt).toBe(
      airingAt * 1000 + 30 * 60 * 1000
    );
    const d = new Date(T0 + 3 * 24 * HOUR);
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    expect(
      volatileExpiryFor({ status: 'NOT_YET_RELEASED', startDate: { day: d.getDate(), month: d.getMonth() + 1, year: d.getFullYear() } })({}, null, T0)
        ?.softExpiresAt
    ).toBe(Math.min(start + 30 * 60 * 1000, T0 + 7 * 24 * HOUR));
    expect(volatileExpiryFor({ status: 'FINISHED' })({ averageScore: 1 }, null, T0)).toBeNull();
  });
});

describe('kitsu episode pages', () => {
  const page = (n0: number, count = 12) => ({
    status: 200,
    headers: { etag: 'W/"v1"' },
    data: {
      meta: { count },
      data: Array.from({ length: 10 }, (_, i) => ({
        id: String(900 + n0 + i),
        type: 'episodes',
        attributes: { number: n0 + i, airdate: '2020-01-01', canonicalTitle: `e${n0 + i}` },
      })),
    },
  });

  it('next-episode lookup reads the cached page: 0 requests when it covers the episode', async () => {
    request.mockResolvedValueOnce(page(1));
    await queryEpisodePage(7, 55, 1, { status: 'FINISHED' });
    expect(request).toHaveBeenCalledTimes(1);
    const resolve = jest.fn(async () => 55);
    const ep = await getEpisodeByNumber({ malId: 7, episodeNumber: 4, info: { status: 'FINISHED' }, resolveKitsuId: resolve });
    expect(ep?.attributes.number).toBe(4);
    expect(request).toHaveBeenCalledTimes(1);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('entity store serves the episode with 0 requests after the cached page is gone', async () => {
    request.mockResolvedValueOnce(page(1));
    await queryEpisodePage(8, 56, 1, { status: 'FINISHED' });
    await cacheService.clearNamespace(EPISODES_PAGE_NS);
    cacheService.resetCacheStateForTests();
    request.mockClear();
    const ep = await getEpisodeByNumber({ malId: 8, episodeNumber: 5, info: { status: 'FINISHED' }, resolveKitsuId: async () => 56 });
    expect(ep?.attributes.number).toBe(5);
    expect(request).not.toHaveBeenCalled();
  });

  it('frontier page of an airing series is fresh until nextAiringAt, then revalidates with If-None-Match (304)', async () => {
    const airingAt = Math.floor(nowMs / 1000) + 2 * 24 * 3600;
    const info = { status: 'RELEASING', nextAiringAt: airingAt };
    request.mockResolvedValueOnce(page(1, 5));
    await queryEpisodePage(9, 57, 1, info);
    advance(24 * HOUR);
    await queryEpisodePage(9, 57, 1, info);
    expect(request).toHaveBeenCalledTimes(1); // still before next airing: 0 requests

    advance(25 * HOUR + 31 * 60 * 1000); // past airingAt + grace
    request.mockResolvedValueOnce({ status: 304, data: '', headers: {} });
    const r = await queryEpisodePage(9, 57, 1, info);
    expect(r.status).toBe('stale');
    await r.revalidation;
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][0].headers['If-None-Match']).toBe('W/"v1"');
  });
});

describe('partial writes from other screens never cost a details refetch', () => {
  it('a Home feed write of the same series keeps the complete details record', async () => {
    const finished = { status: 'FINISHED', nextAiringEpisode: null };
    request.mockResolvedValueOnce(gql([detailsMedia(7, finished)]));
    await loadAnimeDetails(7);
    expect(request).toHaveBeenCalledTimes(1);

    // Home's feed fragment: no genres/rankings/stats/dates/review+recommendation totals.
    await setAnimeMediaMany([
      {
        malId: 7,
        media: {
          id: 1007, idMal: 7, title: { english: 'A7 (new)', romaji: 'R7' }, coverImage: { large: 'c2' },
          bannerImage: 'b', description: 'd', averageScore: 72, episodes: 12, format: 'TV', status: 'FINISHED',
          nextAiringEpisode: null,
        } as never,
      },
    ]);

    cacheService.resetCacheStateForTests();
    const m = await loadAnimeDetails(7);
    await flush();
    expect(request).toHaveBeenCalledTimes(1); // still complete: no forced refetch
    expect(m?.genres).toEqual(['x']);
    expect(m?.reviews?.pageInfo?.total).toBe(4);
    expect(m?.averageScore).toBe(72); // newer volatile value wins
    expect(m?.title?.english).toBe('A7 (new)');
  });
});

describe('a series seen only in Discover', () => {
  it('Discover writes no volatile segment; opening details fetches fresh airing info', async () => {
    await setAnimeMediaMany(
      [{ malId: 8, media: { idMal: 8, title: { english: 'Card 8', romaji: 'c' }, status: 'RELEASING', averageScore: 60, episodes: 12 } as never }],
      undefined,
      'fill-missing'
    );
    expect((await cacheService.get(VOLATILE_NS, volatileKey(8))).hit).toBe(false);

    const partials: unknown[] = [];
    request.mockResolvedValueOnce(gql([detailsMedia(8)]));
    const m = await loadAnimeDetails(8, { onPartial: (p) => partials.push(p) });
    expect(partials).toHaveLength(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(m?.nextAiringEpisode?.episode).toBe(3);
    const vol = await cacheService.get(VOLATILE_NS, volatileKey(8));
    // airing-driven expiry: stale shortly after the next episode airs (3 h + grace), not days later
    expect(vol.meta!.softExpiresAt).toBeLessThanOrEqual(nowMs + 4 * HOUR);
  });
});
