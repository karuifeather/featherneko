/**
 * Phase 4: persisted provider/Kitsu mappings, negative backoff, invalidate-once, aniskip via wrapper.
 */

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('@/cache/fetchWithSourceHealth', () => ({
  fetchWithSourceHealth: jest.fn(),
  fetchJsonWithSourceHealth: jest.fn(),
}));
jest.mock('@/utils/localDb', () => ({
  getLocalAnime: jest.fn().mockResolvedValue(null),
  mergeLocalAnime: jest.fn().mockResolvedValue(undefined),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as cacheService from '@/cache/cacheService';
import { flushIndex } from '@/cache/persistent/cacheIndex';
import { fetchWithSourceHealth, fetchJsonWithSourceHealth } from '@/cache/fetchWithSourceHealth';
import { resolveKitsuAnimeId, resetKitsuResolverMemoryForTests } from '../kitsuResolver';
import { fetchSkipSegments, resetAniskipMemoryForTests } from '../aniskip';
import {
  getShowMatch,
  setShowMatch,
  showMiss,
  invalidateShowMatchOnce,
  clearServedFlag,
  resetShowMatchStateForTests,
  ShowMatchMissError,
  MISS_BACKOFF_MS,
} from '../direct/showMatchCache';

const T0 = 1_800_000_000_000;
let nowMs = T0;
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

async function restart() {
  await flushIndex();
  cacheService.resetCacheStateForTests();
  resetShowMatchStateForTests();
  resetKitsuResolverMemoryForTests();
  resetAniskipMemoryForTests();
}

beforeEach(async () => {
  nowMs = T0;
  jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
  await AsyncStorage.clear();
  await restart();
  jest.clearAllMocks();
});

describe('provider show match persistence', () => {
  it('survives a simulated restart and is flagged as served from cache', async () => {
    await setShowMatch('np:kaa:1', { slug: 'a' });
    await restart();
    const hit = await getShowMatch<{ slug: string }>('np:kaa:1');
    expect(hit).toEqual({ slug: 'a' });
    nowMs += 29 * DAY;
    await restart();
    expect(await getShowMatch('np:kaa:1')).toEqual({ slug: 'a' });
  });

  it('negative-caches misses with escalating backoff', async () => {
    const steps: number[] = [];
    for (let i = 0; i < 5; i++) {
      const err = await showMiss('np:kaa:2', 'no match');
      expect(err).toBeInstanceOf(ShowMatchMissError);
      // blocked now
      await expect(getShowMatch('np:kaa:2')).rejects.toBeInstanceOf(ShowMatchMissError);
      const wait = MISS_BACKOFF_MS[Math.min(i, 3)];
      steps.push(wait);
      nowMs += wait - 1000;
      await expect(getShowMatch('np:kaa:2')).rejects.toBeInstanceOf(ShowMatchMissError);
      nowMs += 2000;
      await expect(getShowMatch('np:kaa:2')).resolves.toBeNull();
    }
    expect(steps).toEqual([HOUR, 6 * HOUR, 24 * HOUR, 7 * DAY, 7 * DAY]);
  });

  it('invalidates a cache-served match once, then guards repeats', async () => {
    await setShowMatch('np:kaa:3', { slug: 'x' });
    await restart();
    clearServedFlag('np:kaa:3');
    await getShowMatch('np:kaa:3'); // served from cache
    expect(await invalidateShowMatchOnce('np:kaa:3')).toBe(true);
    expect(await getShowMatch('np:kaa:3')).toBeNull(); // dropped, persisted too
    await setShowMatch('np:kaa:3', { slug: 'y' });
    await getShowMatch('np:kaa:3'); // memory hit marks served
    expect(await invalidateShowMatchOnce('np:kaa:3')).toBe(false); // within guard window
  });

  it('does not invalidate a freshly resolved match', async () => {
    await setShowMatch('np:kaa:4', { slug: 'x' });
    expect(await invalidateShowMatchOnce('np:kaa:4')).toBe(false);
  });
});

describe('kitsu id persistence', () => {
  it('persists resolved id across restart (no request) and negative-caches misses', async () => {
    const f = fetchWithSourceHealth as jest.Mock;
    f.mockResolvedValueOnce({ data: { data: [{}], included: [{ type: 'anime', id: '77' }] } });
    expect((await resolveKitsuAnimeId({ idMal: 5 }))?.kitsuId).toBe('77');
    await restart();
    f.mockClear();
    expect((await resolveKitsuAnimeId({ idMal: 5 }))?.kitsuId).toBe('77');
    expect(f).not.toHaveBeenCalled();

    // miss: mapping empty, no title -> null, then no more requests for 7d
    f.mockResolvedValue({ data: { data: [] } });
    expect(await resolveKitsuAnimeId({ idMal: 6 })).toBeNull();
    const calls = f.mock.calls.length;
    await restart();
    expect(await resolveKitsuAnimeId({ idMal: 6 })).toBeNull();
    expect(f.mock.calls.length).toBe(calls);
    nowMs += 8 * DAY;
    await restart();
    await resolveKitsuAnimeId({ idMal: 6 });
    expect(f.mock.calls.length).toBeGreaterThan(calls);
  });
});

describe('aniskip via central wrapper', () => {
  it('uses source aniskip, sends ETag and handles 304', async () => {
    const f = fetchJsonWithSourceHealth as jest.Mock;
    const body = { results: [{ skipType: 'op', interval: { startTime: 1, endTime: 90 } }] };
    f.mockResolvedValueOnce({ status: 200, data: body, headers: new Headers({ etag: 'W/"1"' }) });
    expect(await fetchSkipSegments(1, 1)).toHaveLength(1);
    expect(f.mock.calls[0][1].source).toBe('aniskip');
    await restart();
    expect(await fetchSkipSegments(1, 1)).toHaveLength(1);
    expect(f).toHaveBeenCalledTimes(1);
    nowMs += 8 * DAY;
    await restart();
    f.mockResolvedValueOnce({ status: 304, data: undefined, headers: new Headers() });
    // Stale: served at once, revalidated in the background with the stored ETag.
    expect(await fetchSkipSegments(1, 1)).toHaveLength(1);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    expect(f).toHaveBeenCalledTimes(2);
    expect(f.mock.calls[1][1].headers).toEqual({ 'If-None-Match': 'W/"1"' });
  });

  it('caches a 404 as "no segments" and removes legacy per-episode keys', async () => {
    const f = fetchJsonWithSourceHealth as jest.Mock;
    await AsyncStorage.setItem('featherneko_aniskip_9-9', '{"at":1,"segments":[]}');
    f.mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }));
    expect(await fetchSkipSegments(2, 3)).toEqual([]);
    await restart();
    expect(await fetchSkipSegments(2, 3)).toEqual([]);
    expect(f).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    expect(await AsyncStorage.getItem('featherneko_aniskip_9-9')).toBeNull();
  });
});
