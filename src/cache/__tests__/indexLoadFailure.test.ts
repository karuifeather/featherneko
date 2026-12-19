/**
 * The launch cleanup must never delete cached bodies because the index could not be read.
 * On Android a single AsyncStorage value over ~2 MB fails to read (CursorWindow limit); a
 * corrupt index parses to nothing. Either way the orphan sweep would see every body as
 * "not in the index" and wipe the whole cache.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as cacheService from '../cacheService';
import { setTtlJitterEnabled } from '../policyEngine';
import { flushIndex, getIndexEntries } from '../persistent/cacheIndex';
import { cleanupPersistentCache } from '../persistent/eviction';
import { cachedQuery } from '../query/cachedQuery';
import { META_INDEX_KEY, ENTRY_PREFIX } from '../keys';
import { decodeIndex, encodeIndex } from '../storage/asyncStorageCacheStorage';
import type { IndexEntry } from '../storage/cacheStorage';

async function bodyKeys(): Promise<string[]> {
  return (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(ENTRY_PREFIX + ':'));
}

async function seed(): Promise<void> {
  await cacheService.set('ANILIST_REVIEWS', '21', [{ id: 1 }]);
  await cacheService.set('ANILIST_REVIEW_BODY', '1', { body: 'x' });
  await cacheService.set('ANILIST_CHARACTERS', '21', [{ id: 2 }]);
  await flushIndex();
  cacheService.resetCacheStateForTests();
}

beforeEach(async () => {
  await AsyncStorage.clear();
  cacheService.resetCacheStateForTests();
  setTtlJitterEnabled(false);
});

describe('index load failure', () => {
  it('keeps bodies and rebuilds the index when reading the index throws', async () => {
    await seed();
    expect(await bodyKeys()).toHaveLength(3);

    // The storage mock's methods are jest.fn: patch by hand (restoreAllMocks would wipe them).
    const store = AsyncStorage as unknown as { getItem: (k: string) => Promise<string | null> };
    const realGet = store.getItem;
    store.getItem = async (k: string) => {
      if (k === META_INDEX_KEY) throw new Error('Row too big to fit into CursorWindow');
      return realGet(k);
    };
    try {
      await cleanupPersistentCache();
    } finally {
      store.getItem = realGet;
    }
    expect(await bodyKeys()).toHaveLength(3);
    // Rebuilt from the bodies, so they stay counted and evictable.
    expect(getIndexEntries()).toHaveLength(3);

    const fetcher = jest.fn(async () => [{ id: 9 }]);
    expect(await cachedQuery('ANILIST_REVIEWS', '21', fetcher)).toEqual([{ id: 1 }]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps bodies when the persisted index is corrupt', async () => {
    await seed();
    await AsyncStorage.setItem(META_INDEX_KEY, '{not json');

    await cleanupPersistentCache();
    expect(await bodyKeys()).toHaveLength(3);
    expect(getIndexEntries()).toHaveLength(3);
  });

  it('still deletes true orphans when the index loaded fine', async () => {
    await seed();
    await AsyncStorage.setItem(`${ENTRY_PREFIX}:ANILIST_REVIEWS:stray`, '{"meta":{}}');

    await cleanupPersistentCache();
    expect(await bodyKeys()).toHaveLength(3);
  });

  it('reads a v1 (array of objects) index written by older builds', async () => {
    await seed();
    const v2 = JSON.parse((await AsyncStorage.getItem(META_INDEX_KEY))!);
    await AsyncStorage.setItem(META_INDEX_KEY, JSON.stringify(decodeIndex(v2)));
    cacheService.resetCacheStateForTests();

    await cleanupPersistentCache();
    expect(getIndexEntries()).toHaveLength(3);
    expect(await bodyKeys()).toHaveLength(3);
  });
});

describe('compact index format', () => {
  const T = 1_800_000_000_000;
  const entry = (i: number): IndexEntry => ({
    namespace: i % 2 ? 'ANILIST_GENRE_PAGE' : 'MAL_FORUM_TOPIC_PAGE',
    key: i % 2 ? `Action|POPULARITY_DESC|FINISHED|TV|p${i}` : `topic_2145678_o${i}`,
    hashedKey: 'ignored',
    softExpiresAt: T + i,
    hardExpiresAt: T + 2 * i,
    lastAccessedAt: T,
    accessCount: i % 7,
    negative: i % 11 === 0,
    immutable: i % 3 === 0,
    updatedAt: T,
    fetchedAt: T,
    contentHash: 'h6qq64.12345',
    ttlMultiplier: i % 5 === 0 ? 4 : 1,
    unchangedCount: i % 4,
  });

  it('round-trips every field (hashedKey derived from key)', () => {
    const entries = Array.from({ length: 50 }, (_, i) => entry(i + 1));
    const back = decodeIndex(JSON.parse(JSON.stringify(encodeIndex(entries))));
    const sort = (a: IndexEntry[]) => [...a].sort((x, y) => x.key.localeCompare(y.key));
    expect(sort(back).map(({ hashedKey: _h, ...r }) => r)).toEqual(
      sort(entries).map(({ hashedKey: _h, ...r }) => r)
    );
  });

  it('keeps a full 5,100-entry index far below the 2 MB single-value read limit', () => {
    const entries = Array.from({ length: 5100 }, (_, i) => entry(i + 1));
    const compact = JSON.stringify(encodeIndex(entries)).length;
    const legacy = JSON.stringify(entries).length;
    expect(compact).toBeLessThan(1024 * 1024);
    expect(compact).toBeLessThan(legacy * 0.6);
  });

  it('stays under 1.5 MB at the 8,000-entry global cap', () => {
    const entries = Array.from({ length: 8100 }, (_, i) => entry(i + 1));
    expect(JSON.stringify(encodeIndex(entries)).length).toBeLessThan(1.5 * 1024 * 1024);
  });

  it('rejects an unrecognized index instead of treating it as empty', () => {
    expect(() => decodeIndex({ hello: 1 })).toThrow();
  });
});
