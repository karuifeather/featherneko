/**
 * Cache core harness (plan Phase 0/1): request counting for cachedQuery, context
 * immutability, conditional revalidation, change-rate backoff, write-behind index, eviction.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as cacheService from '../cacheService';
import { setTtlJitterEnabled, resolvePolicy, computeEntryExpiry } from '../policyEngine';
import { cachedQuery, cachedQueryResult, refreshCachedQuery, markStale } from '../query/cachedQuery';
import { subscribe } from '../query/subscribe';
import { fetched, notModified } from '../query/types';
import { clearRefetchGuards, tryAcquireForcedRefetch } from '../query/refetchGuard';
import { flushIndex, getIndexEntries } from '../persistent/cacheIndex';
import { runIndexEviction, sweepOrphans, cleanupPersistentCache } from '../persistent/eviction';
import { onAppBackground } from '../persistent/lifecycle';
import { resetSourceHealth, markRateLimited } from '../source/sourceHealth';
import { META_INDEX_KEY, ENTRY_PREFIX } from '../keys';
import { decodeIndex } from '../storage/asyncStorageCacheStorage';
import type { CacheEntryMeta } from '../types';

const T0 = 1_800_000_000_000;
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** ANILIST_FEED (the generic namespace used below): 24 h soft, 30 d hard. */
const FEED_SOFT = 24 * HOUR;
const PAST_FEED_SOFT = FEED_SOFT + MIN;
const PAST_FEED_HARD = 31 * DAY;

let nowMs = T0;
const advance = (ms: number) => {
  nowMs += ms;
};
const flushPromises = async (n = 10) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

/** Simulate an app restart: drop all in-process state, keep AsyncStorage. */
async function restart(): Promise<void> {
  await flushIndex();
  cacheService.resetCacheStateForTests();
}

async function metaOf(ns: string, key: string): Promise<CacheEntryMeta | undefined> {
  return (await cacheService.get(ns, key)).meta;
}

beforeEach(async () => {
  nowMs = T0;
  jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
  await AsyncStorage.clear();
  cacheService.resetCacheStateForTests();
  clearRefetchGuards();
  resetSourceHealth();
  setTtlJitterEnabled(false);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('cachedQuery request counting', () => {
  it('second read within soft TTL makes 0 requests (memory and after restart)', async () => {
    const fetcher = jest.fn(async () => ({ items: [1, 2] }));
    expect(await cachedQuery('ANILIST_FEED', 'home', fetcher)).toEqual({ items: [1, 2] });
    expect(fetcher).toHaveBeenCalledTimes(1);

    advance(10 * MIN);
    expect(await cachedQuery('ANILIST_FEED', 'home', fetcher)).toEqual({ items: [1, 2] });
    expect(fetcher).toHaveBeenCalledTimes(1);

    await restart();
    expect(await cachedQuery('ANILIST_FEED', 'home', fetcher)).toEqual({ items: [1, 2] });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('stale entry: returns stale now, 1 background request, subscriber receives fresh data', async () => {
    await cachedQuery('ANILIST_FEED', 'home', async () => ({ v: 1 }));
    advance(PAST_FEED_SOFT); // past soft, within hard

    const received: unknown[] = [];
    const got = new Promise<unknown>((resolve) =>
      subscribe('ANILIST_FEED', 'home', (d) => {
        received.push(d);
        resolve(d);
      })
    );
    const fetcher = jest.fn(async () => ({ v: 2 }));
    const r = await cachedQueryResult('ANILIST_FEED', 'home', fetcher);
    expect(r.data).toEqual({ v: 1 });
    expect(r.status).toBe('stale');
    expect(r.revalidating).toBe(true);

    expect(await got).toEqual({ v: 2 });
    await r.revalidation;
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(received).toEqual([{ v: 2 }]);
    // now fresh: no further requests
    expect(await cachedQuery('ANILIST_FEED', 'home', fetcher)).toEqual({ v: 2 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('two concurrent mounts on a miss make 1 request', async () => {
    let resolveFetch!: (v: unknown) => void;
    const fetcher = jest.fn(
      () => new Promise<{ v: number }>((r) => (resolveFetch = r as (v: unknown) => void))
    );
    const a = cachedQuery('ANILIST_FEED', 'home', fetcher);
    const b = cachedQuery('ANILIST_FEED', 'home', fetcher);
    await flushPromises();
    resolveFetch({ v: 1 });
    expect(await Promise.all([a, b])).toEqual([{ v: 1 }, { v: 1 }]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('concurrent mounts on a stale entry make 1 background request', async () => {
    await cachedQuery('ANILIST_FEED', 'home', async () => ({ v: 1 }));
    advance(PAST_FEED_SOFT);
    const fetcher = jest.fn(async () => ({ v: 2 }));
    const [a, b] = await Promise.all([
      cachedQueryResult('ANILIST_FEED', 'home', fetcher),
      cachedQueryResult('ANILIST_FEED', 'home', fetcher),
    ]);
    await Promise.all([a.revalidation, b.revalidation]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('hard-expired entry makes 1 blocking request and returns new data', async () => {
    await cachedQuery('ANILIST_FEED', 'home', async () => ({ v: 1 }));
    advance(PAST_FEED_HARD);
    const fetcher = jest.fn(async () => ({ v: 2 }));
    const r = await cachedQueryResult('ANILIST_FEED', 'home', fetcher);
    expect(r.data).toEqual({ v: 2 });
    expect(r.source).toBe('network');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('fetch error serves the expired copy when allowStaleOnError', async () => {
    await cachedQuery('ANILIST_FEED', 'home', async () => ({ v: 1 }));
    advance(PAST_FEED_HARD);
    const r = await cachedQueryResult('ANILIST_FEED', 'home', async () => {
      throw new Error('boom');
    });
    expect(r.data).toEqual({ v: 1 });
    expect(r.source).toBe('stale-fallback');
    await expect(
      cachedQuery('ANILIST_FEED', 'other', async () => {
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');
  });

  it('skips background revalidation while the source is rate limited', async () => {
    await cachedQuery('ANILIST_FEED', 'home', async () => ({ v: 1 }));
    advance(PAST_FEED_SOFT);
    markRateLimited('anilist', 10 * MIN);
    const fetcher = jest.fn(async () => ({ v: 2 }));
    const r = await cachedQueryResult('ANILIST_FEED', 'home', fetcher);
    expect(r.data).toEqual({ v: 1 });
    expect(r.revalidating).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('negative entry returns null without a request', async () => {
    await cacheService.setNegative('KITSU_ID_MAP', 'mal:1', 'no mapping');
    const fetcher = jest.fn(async () => 'x');
    expect(await cachedQuery('KITSU_ID_MAP', 'mal:1', fetcher)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('validate() rejects payloads from being cached', async () => {
    const fetcher = jest.fn(async () => [] as number[]);
    await cachedQuery<number[]>('ANILIST_FEED', 'empty', fetcher, null, { validate: (d) => d.length > 0 });
    await cachedQuery<number[]>('ANILIST_FEED', 'empty', fetcher, null, { validate: (d) => d.length > 0 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('memory-only namespace is never persisted', async () => {
    await cachedQuery('ANILIST_SEARCH', 'q=naruto', async () => ['n']);
    const keys = await AsyncStorage.getAllKeys();
    expect(keys.some((k) => k.includes('ANILIST_SEARCH'))).toBe(false);
    const fetcher = jest.fn(async () => ['n2']);
    expect(await cachedQuery('ANILIST_SEARCH', 'q=naruto', fetcher)).toEqual(['n']);
    advance(61 * MIN);
    expect(await cachedQuery('ANILIST_SEARCH', 'q=naruto', fetcher)).toEqual(['n2']);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('markStale makes the next read revalidate', async () => {
    await cachedQuery('PROVIDER_SHOW_MAP', 'k', async () => 'slug-a');
    await markStale('PROVIDER_SHOW_MAP', 'k');
    // revalidationMode none: stale is reused optimistically until hard expiry
    const fetcher = jest.fn(async () => 'slug-b');
    expect(await cachedQuery('PROVIDER_SHOW_MAP', 'k', fetcher)).toBe('slug-a');
    expect(fetcher).not.toHaveBeenCalled();
    expect(await cachedQuery('PROVIDER_SHOW_MAP', 'k', fetcher, null, { force: true })).toBe('slug-b');
  });
});

describe('context-driven immutability and data-driven expiry', () => {
  it('airing frontier episode page is not immutable; finished page is', async () => {
    await cacheService.set('KITSU_EPISODES_PAGE', 'airing:3', { eps: [] }, {
      isFrontierPage: true,
      isCompletedSeries: false,
    });
    await cacheService.set('KITSU_EPISODES_PAGE', 'done:3', { eps: [] }, {
      isFrontierPage: false,
      isCompletedSeries: true,
    });
    const airing = (await metaOf('KITSU_EPISODES_PAGE', 'airing:3'))!;
    const done = (await metaOf('KITSU_EPISODES_PAGE', 'done:3'))!;
    expect(airing.immutable).toBe(false);
    expect(airing.softExpiresAt! - T0).toBe(6 * HOUR);
    expect(airing.hardExpiresAt! - T0).toBe(30 * DAY);
    expect(done.immutable).toBe(true);
    expect(done.hardExpiresAt! - T0).toBe(365 * DAY);

    advance(7 * HOUR);
    expect((await cacheService.get('KITSU_EPISODES_PAGE', 'airing:3')).status).toBe('stale');
    expect((await cacheService.get('KITSU_EPISODES_PAGE', 'done:3')).status).toBe('immutable');
  });

  it('characters without context are not immutable and use the airing TTL', async () => {
    await cacheService.set('ANILIST_CHARACTERS', '1', [1]);
    const m = (await metaOf('ANILIST_CHARACTERS', '1'))!;
    expect(m.immutable).toBe(false);
    expect(m.softExpiresAt! - T0).toBe(14 * DAY);
    await cacheService.set('ANILIST_CHARACTERS', '2', [1], { animeStatus: 'FINISHED' });
    expect((await metaOf('ANILIST_CHARACTERS', '2'))!.softExpiresAt! - T0).toBe(90 * DAY);
  });

  it('immutable entries still expire at hardExpiresAt', async () => {
    await cacheService.set('ANIME_MEDIA_STABLE', 'stable:1', { id: 1 }, null, { immutable: true });
    expect((await cacheService.get('ANIME_MEDIA_STABLE', 'stable:1')).status).toBe('immutable');
    advance(366 * DAY);
    expect((await cacheService.get('ANIME_MEDIA_STABLE', 'stable:1')).status).toBe('expired');
  });

  it('volatile media refreshes just after nextAiringEpisode.airingAt', async () => {
    const airingAtSec = Math.floor((T0 + 2 * HOUR) / 1000);
    await cacheService.set('ANIME_MEDIA_VOLATILE', 'volatile:1', {
      averageScore: 80,
      nextAiringEpisode: { episode: 5, airingAt: airingAtSec },
    });
    const m = (await metaOf('ANIME_MEDIA_VOLATILE', 'volatile:1'))!;
    expect(m.softExpiresAt).toBe(airingAtSec * 1000 + 30 * MIN);
  });

  it('volatile media with a past airingAt falls back to the TTL (no 5-min loop)', async () => {
    await cacheService.set('ANIME_MEDIA_VOLATILE', 'volatile:2', {
      nextAiringEpisode: { episode: 5, airingAt: Math.floor((T0 - 2 * HOUR) / 1000) },
    });
    const m = (await metaOf('ANIME_MEDIA_VOLATILE', 'volatile:2'))!;
    expect(m.softExpiresAt! - T0).toBe(7 * DAY);
  });

  it('per-call expiryFrom overrides TTLs', async () => {
    await cachedQuery('ANILIST_CALENDAR', 'week', async () => ({ next: T0 + 3 * HOUR }), null, {
      expiryFrom: (d) => ({ softExpiresAt: d.next }),
    });
    expect((await metaOf('ANILIST_CALENDAR', 'week'))!.softExpiresAt).toBe(T0 + 3 * HOUR);
  });

  it('jitter stays within +-10%', () => {
    setTtlJitterEnabled(true);
    const p = resolvePolicy('ANILIST_FEED');
    for (let i = 0; i < 50; i++) {
      const e = computeEntryExpiry(p, null, {}, T0);
      const soft = e.softExpiresAt - T0;
      expect(soft).toBeGreaterThanOrEqual(FEED_SOFT * 0.9);
      expect(soft).toBeLessThanOrEqual(FEED_SOFT * 1.1);
    }
  });
});

describe('conditional revalidation and change-rate backoff', () => {
  it('notModified keeps data, resets soft TTL, bumps unchangedCount, no notify; survives restart', async () => {
    await cachedQuery('KITSU_EPISODES_PAGE', 'p1', async () => fetched({ eps: [1] }, { etag: 'W/"a"' }), {
      isFrontierPage: true,
    });
    advance(7 * HOUR); // frontier soft 6 h
    const listener = jest.fn();
    subscribe('KITSU_EPISODES_PAGE', 'p1', listener);
    const fetcher = jest.fn(async (prev?: { data: { eps: number[] }; validator?: { etag?: string } }) => {
      expect(prev?.validator?.etag).toBe('W/"a"');
      return notModified();
    });
    const r = await cachedQueryResult('KITSU_EPISODES_PAGE', 'p1', fetcher, { isFrontierPage: true });
    await r.revalidation;
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();

    const m = (await metaOf('KITSU_EPISODES_PAGE', 'p1'))!;
    expect(m.softExpiresAt).toBe(nowMs + 6 * HOUR);
    expect(m.unchangedCount).toBe(1);
    expect(m.validator?.etag).toBe('W/"a"');

    await restart();
    const again = jest.fn(async () => ({ eps: [9] }));
    expect(await cachedQuery('KITSU_EPISODES_PAGE', 'p1', again, { isFrontierPage: true })).toEqual({
      eps: [1],
    });
    expect(again).not.toHaveBeenCalled();
  });

  it('identical content doubles the soft TTL (cap 8x); changed content resets to 1x', async () => {
    const soft = FEED_SOFT;
    await cachedQuery('ANILIST_FEED', 'home', async () => ({ v: 1 }));

    const revalidateWith = async (v: number) => {
      const m = (await metaOf('ANILIST_FEED', 'home'))!;
      nowMs = m.softExpiresAt! + 1;
      const r = await cachedQueryResult('ANILIST_FEED', 'home', async () => ({ v }));
      await r.revalidation;
      return (await metaOf('ANILIST_FEED', 'home'))!;
    };

    let m = await revalidateWith(1);
    expect(m.ttlMultiplier).toBe(2);
    expect(m.softExpiresAt! - nowMs).toBe(2 * soft);
    m = await revalidateWith(1);
    expect(m.ttlMultiplier).toBe(4);
    expect(m.softExpiresAt! - nowMs).toBe(4 * soft);
    m = await revalidateWith(1);
    m = await revalidateWith(1);
    expect(m.ttlMultiplier).toBe(8);
    expect(m.unchangedCount).toBe(4);

    const listener = jest.fn();
    subscribe('ANILIST_FEED', 'home', listener);
    m = await revalidateWith(2);
    expect(m.ttlMultiplier).toBe(1);
    expect(m.unchangedCount).toBe(0);
    expect(m.softExpiresAt! - nowMs).toBe(soft);
    expect(listener).toHaveBeenCalledWith({ v: 2 }, expect.anything());
  });

  it('unchanged revalidation skips the body write', async () => {
    await cachedQuery('ANILIST_FEED', 'home', async () => ({ v: 1 }));
    advance(PAST_FEED_SOFT);
    const setItem = jest.spyOn(AsyncStorage, 'setItem');
    setItem.mockClear();
    const r = await cachedQueryResult('ANILIST_FEED', 'home', async () => ({ v: 1 }));
    await r.revalidation;
    const bodyWrites = setItem.mock.calls.filter(([k]: unknown[]) => String(k).startsWith(ENTRY_PREFIX));
    expect(bodyWrites).toHaveLength(0);
  });
});

describe('write-behind index', () => {
  it('Promise.all of 20 sets loses no index entries', async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => cacheService.set('ANILIST_FEED', `k${i}`, { i }))
    );
    await flushIndex();
    const raw = decodeIndex(JSON.parse((await AsyncStorage.getItem(META_INDEX_KEY))!));
    expect(raw).toHaveLength(20);
    await restart();
    await cacheService.get('ANILIST_FEED', 'k0'); // triggers index load
    expect(getIndexEntries('ANILIST_FEED')).toHaveLength(20);
  });

  it('setMany writes N entries with one index write', async () => {
    const setItem = jest.spyOn(AsyncStorage, 'setItem');
    setItem.mockClear();
    await cacheService.setMany(
      Array.from({ length: 50 }, (_, i) => ({ namespace: 'ANIME_MEDIA_VOLATILE', key: `volatile:${i}`, data: { i } }))
    );
    await flushIndex();
    expect(setItem.mock.calls.filter(([k]: unknown[]) => k === META_INDEX_KEY)).toHaveLength(1);
    expect(getIndexEntries('ANIME_MEDIA_VOLATILE')).toHaveLength(50);
  });

  it('at scale (>1500 entries) 20 more sets still cost at most 1 index write', async () => {
    await cacheService.setMany(
      Array.from({ length: 1600 }, (_, i) => ({ namespace: 'ANILIST_LIST_PAGE', key: `p${i}`, data: i }))
    );
    await flushIndex();
    const setItem = jest.spyOn(AsyncStorage, 'setItem');
    setItem.mockClear();
    for (let i = 0; i < 20; i++) await cacheService.set('ANILIST_FEED', `k${i}`, i);
    await flushPromises();
    await flushIndex();
    expect(setItem.mock.calls.filter(([k]: unknown[]) => k === META_INDEX_KEY).length).toBeLessThanOrEqual(1);
  });

  it('reads alone do not schedule index writes', async () => {
    await cacheService.set('ANILIST_FEED', 'a', 1);
    await flushIndex();
    const setItem = jest.spyOn(AsyncStorage, 'setItem');
    setItem.mockClear();
    for (let i = 0; i < 5; i++) await cacheService.get('ANILIST_FEED', 'a');
    await new Promise((r) => setTimeout(r, 10));
    expect(setItem.mock.calls.filter(([k]: unknown[]) => k === META_INDEX_KEY)).toHaveLength(0);
    await flushIndex(); // background flush carries access times
    expect(setItem.mock.calls.filter(([k]: unknown[]) => k === META_INDEX_KEY)).toHaveLength(1);
  });

  it('reads update lastAccessedAt in the index (LRU by read)', async () => {
    await cacheService.set('ANILIST_FEED', 'a', 1);
    advance(5 * MIN);
    await cacheService.get('ANILIST_FEED', 'a');
    const e = getIndexEntries('ANILIST_FEED')[0];
    expect(e.lastAccessedAt).toBe(nowMs);
    expect(e.accessCount).toBe(1);
  });
});

describe('eviction', () => {
  it('covers ANIME_MEDIA_STABLE and ANIME_MEDIA_VOLATILE once past hard TTL', async () => {
    await cacheService.set('ANIME_MEDIA_STABLE', 'stable:1', { id: 1 }, null, { immutable: true });
    await cacheService.set('ANIME_MEDIA_VOLATILE', 'volatile:1', { averageScore: 1 });
    advance(31 * DAY);
    await runIndexEviction();
    expect(getIndexEntries('ANIME_MEDIA_VOLATILE')).toHaveLength(0);
    expect(getIndexEntries('ANIME_MEDIA_STABLE')).toHaveLength(1);
    advance(366 * DAY);
    await runIndexEviction();
    expect(getIndexEntries('ANIME_MEDIA_STABLE')).toHaveLength(0);
    const keys = await AsyncStorage.getAllKeys();
    expect(keys.filter((k) => k.startsWith(ENTRY_PREFIX))).toHaveLength(0);
  });

  it('orphan sweep deletes stored entries missing from the index', async () => {
    await cacheService.set('ANILIST_FEED', 'kept', 1);
    await AsyncStorage.setItem(`${ENTRY_PREFIX}:ANILIST_FEED:orphan`, '{"meta":{},"data":1}');
    const r = await sweepOrphans();
    expect(r.orphaned).toBe(1);
    const keys = await AsyncStorage.getAllKeys();
    expect(keys).not.toContain(`${ENTRY_PREFIX}:ANILIST_FEED:orphan`);
    expect(getIndexEntries('ANILIST_FEED')).toHaveLength(1);
  });

  it('AppState background flushes the index and evicts expired entries', async () => {
    await cacheService.set('ANILIST_GENRE_PAGE', 'g1', 1);
    advance(31 * DAY); // past the 30 d hard TTL
    await onAppBackground();
    const raw = decodeIndex(JSON.parse((await AsyncStorage.getItem(META_INDEX_KEY)) ?? '[]'));
    expect(raw).toHaveLength(0);
  });

  it('full cleanup runs without error on an empty cache', async () => {
    await expect(cleanupPersistentCache()).resolves.toMatchObject({ expired: 0 });
  });
});

describe('pull-to-refresh guard', () => {
  it('allows one forced refetch per 60 s per key', async () => {
    expect(tryAcquireForcedRefetch('ANILIST_FEED', 'home')).toBe(true);
    expect(tryAcquireForcedRefetch('ANILIST_FEED', 'home')).toBe(false);
    expect(tryAcquireForcedRefetch('ANILIST_FEED', 'other')).toBe(true);
    advance(61 * 1000);
    expect(tryAcquireForcedRefetch('ANILIST_FEED', 'home')).toBe(true);
  });

  it('refreshCachedQuery forces once, then serves current inside the window', async () => {
    const fetcher = jest.fn(async () => ({ v: 1 }));
    await cachedQuery('ANILIST_FEED', 'home', fetcher);
    await refreshCachedQuery('ANILIST_FEED', 'home', fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await refreshCachedQuery('ANILIST_FEED', 'home', fetcher);
    await refreshCachedQuery('ANILIST_FEED', 'home', fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
