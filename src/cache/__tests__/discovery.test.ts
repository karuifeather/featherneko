/**
 * Discovery caching: pure key / expiry logic and a mocked-network "remount inside soft TTL
 * makes 0 requests" check through the AniList source wrapper.
 */

import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as cacheService from '../cacheService';
import { setTtlJitterEnabled } from '../policyEngine';
import { clearRefetchGuards } from '../query/refetchGuard';
import { resetSourceHealth } from '../source/sourceHealth';
import { cachedQuery } from '../query';
import { anilistGraphql } from '../anilistGraphql';
import { setAnimeMediaMany, getAnimeMedia } from '../animeMediaCache';
import {
  calendarExpiry,
  CALENDAR_MAX_SOFT_MS,
  CALENDAR_MIN_SOFT_MS,
  genrePageKey,
  listPageKey,
  normalizeSearchKey,
} from '../utils/discoveryKeys';

const T0 = 1_800_000_000_000;
const MIN = 60 * 1000;
let nowMs = T0;

describe('discoveryKeys', () => {
  it('normalizes search keys (case, whitespace, empty filters)', () => {
    expect(normalizeSearchKey('  Naruto   Shippuden ', { genre: 'Action', year: null, season: '' })).toBe(
      normalizeSearchKey('naruto shippuden', { genre: 'action' })
    );
    expect(normalizeSearchKey('a', { year: 2020 })).not.toBe(normalizeSearchKey('a', { year: 2021 }));
    expect(normalizeSearchKey('a', {})).not.toBe(normalizeSearchKey('b', {}));
  });

  it('list keys ignore var order, functions and per-page differences by page number', () => {
    const q = 'query { x }';
    expect(listPageKey(q, { season: 'FALL', seasonYear: 2026 }, 1)).toBe(
      listPageKey(q, { seasonYear: 2026, season: 'FALL' }, 1)
    );
    expect(listPageKey(q, () => 1, 1)).toBe(listPageKey(q, undefined, 1));
    expect(listPageKey(q, {}, 1)).not.toBe(listPageKey(q, {}, 2));
    expect(genrePageKey('Action', 'POP', 'ALL', 'ALL', 2)).toContain('|2');
  });

  it('calendar expiry: next upcoming airingAt + grace, clamped to [15 min, 12 h]', () => {
    const at = (offsetMs: number) => Math.floor((T0 + offsetMs) / 1000);
    // next airing in 40 min -> 40 + 10 grace
    expect(calendarExpiry([{ airingAt: at(-60 * MIN) }, { airingAt: at(40 * MIN) }, { airingAt: at(90 * MIN) }], T0).softExpiresAt).toBe(
      T0 + 50 * MIN
    );
    // next airing in 1 min -> floor 15 min
    expect(calendarExpiry([{ airingAt: at(1 * MIN) }], T0).softExpiresAt).toBe(T0 + CALENDAR_MIN_SOFT_MS);
    // next airing in 30 h -> cap 12 h
    expect(calendarExpiry([{ airingAt: at(30 * 60 * MIN) }], T0).softExpiresAt).toBe(T0 + CALENDAR_MAX_SOFT_MS);
    // nothing upcoming / empty -> minimum
    expect(calendarExpiry([{ airingAt: at(-5 * MIN) }], T0).softExpiresAt).toBe(T0 + CALENDAR_MIN_SOFT_MS);
    expect(calendarExpiry([], T0).softExpiresAt).toBe(T0 + CALENDAR_MIN_SOFT_MS);
  });
});

describe('discovery network behavior', () => {
  let requestSpy: jest.SpyInstance;

  beforeEach(async () => {
    nowMs = T0;
    jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
    await AsyncStorage.clear();
    cacheService.resetCacheStateForTests();
    clearRefetchGuards();
    resetSourceHealth();
    setTtlJitterEnabled(false);
    requestSpy = jest.spyOn(axios, 'request').mockImplementation(async (cfg: any) => ({
      data: { data: { Page: { media: [{ id: 1, idMal: 1 }], pageInfo: { hasNextPage: true } } } },
      status: 200,
      statusText: 'OK',
      headers: {},
      config: cfg,
    }));
  });

  afterEach(() => jest.restoreAllMocks());

  const loadPage = (page: number) =>
    cachedQuery('ANILIST_LIST_PAGE', listPageKey('q', { type: 'ANIME' }, page), async () => {
      const res = await anilistGraphql<any>('q', { page }, 'ANILIST_LIST_PAGE');
      return { media: res.data.Page.media, hasNextPage: res.data.Page.pageInfo.hasNextPage };
    });

  it('second load (remount) inside the soft TTL makes 0 requests; other pages do request', async () => {
    const a = await loadPage(1);
    expect(a?.media).toHaveLength(1);
    expect(requestSpy).toHaveBeenCalledTimes(1);
    expect(requestSpy.mock.calls[0][0].url).toBe('https://graphql.anilist.co');

    nowMs += 30 * MIN;
    const b = await loadPage(1);
    expect(b).toEqual(a);
    expect(requestSpy).toHaveBeenCalledTimes(1);

    await loadPage(2);
    expect(requestSpy).toHaveBeenCalledTimes(2);
  });

  it('setAnimeMediaMany writes stable + volatile for every media and dedupes by malId', async () => {
    await setAnimeMediaMany([
      { malId: 1, media: { id: 10, idMal: 1, title: { romaji: 'A' }, averageScore: 80 } as any },
      { malId: 1, media: { id: 10, idMal: 1, title: { romaji: 'A' }, averageScore: 80 } as any },
      { malId: 2, media: { id: 11, idMal: 2, title: { romaji: 'B' }, averageScore: 70 } as any },
    ]);
    const one = await getAnimeMedia(1);
    const two = await getAnimeMedia(2);
    expect((one as any)?.title?.romaji).toBe('A');
    expect((two as any)?.averageScore).toBe(70);
  });
});
