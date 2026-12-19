/**
 * Metadata index for the response cache, held in memory with write-behind persistence.
 *
 * - One in-memory Map is the source of truth while the app runs. Reads bump
 *   lastAccessedAt/accessCount here (true LRU-by-read), writes upsert here.
 * - The Map is persisted serialized (one flush at a time) and debounced, so N writes cost
 *   one index write and concurrent writers cannot lose each other's updates.
 * - flushIndex() forces a write (called on AppState background).
 *
 * Also owns the shared CacheStorage singleton used by responseCache and eviction.
 */

import type { CacheEntryMeta } from '../types';
import type { CacheStorage, IndexEntry } from '../storage/cacheStorage';
import { AsyncStorageCacheStorage } from '../storage/asyncStorageCacheStorage';
import { hashKey } from '../utils/hashing';
import { now } from '../utils/clock';
import { recordCacheMetric } from '../metrics/cacheMetrics';

export const INDEX_FLUSH_DEBOUNCE_MS = 2000;

let storage: CacheStorage | null = null;

export function getCacheStorage(): CacheStorage {
  if (!storage) storage = new AsyncStorageCacheStorage();
  return storage;
}

/** Tests: swap the storage backend. */
export function setCacheStorageForTests(s: CacheStorage | null): void {
  storage = s;
}

const map = new Map<string, IndexEntry>();
let loadPromise: Promise<void> | null = null;
let generation = 0;
let dirty = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushChain: Promise<void> = Promise.resolve();
let loadFailed = false;

function idxKey(namespace: string, key: string): string {
  return `${namespace}:${key}`;
}

export function metaToIndexEntry(meta: CacheEntryMeta): IndexEntry {
  return {
    namespace: meta.namespace,
    key: meta.key,
    hashedKey: hashKey(meta.key),
    softExpiresAt: meta.softExpiresAt,
    hardExpiresAt: meta.hardExpiresAt,
    lastAccessedAt: meta.lastAccessedAt,
    accessCount: meta.accessCount,
    negative: meta.negative,
    immutable: meta.immutable,
    updatedAt: meta.updatedAt,
    fetchedAt: meta.fetchedAt,
    contentHash: meta.contentHash,
    ttlMultiplier: meta.ttlMultiplier,
    unchangedCount: meta.unchangedCount,
  };
}

/** Load the persisted index once. In-memory upserts made before load completes win. */
export function ensureIndexLoaded(): Promise<void> {
  if (!loadPromise) {
    const gen = generation;
    loadPromise = (async () => {
      const entries = await getCacheStorage().getIndex();
      if (gen !== generation) return;
      for (const e of entries) {
        if (!e || typeof e.namespace !== 'string' || typeof e.key !== 'string') continue;
        const k = idxKey(e.namespace, e.key);
        if (!map.has(k)) map.set(k, e);
      }
    })().catch(() => {
      // Unreadable / corrupt index: start empty. The orphan sweep re-adopts every valid body
      // (it never deletes a readable, unexpired entry just because the index lost it).
      if (gen !== generation) return;
      loadFailed = true;
      recordCacheMetric('index_load_failed', { delta: 1 });
    });
  }
  return loadPromise;
}

function scheduleFlush(): void {
  dirty = true;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushIndex().catch(() => {});
  }, INDEX_FLUSH_DEBOUNCE_MS);
  (flushTimer as { unref?: () => void }).unref?.();
}

/** Persist the index now (serialized with any in-flight flush). */
export function flushIndex(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const gen = generation;
  flushChain = flushChain.then(async () => {
    if (!dirty || gen !== generation) return;
    dirty = false;
    const snapshot = [...map.values()];
    try {
      await getCacheStorage().updateIndex(snapshot);
      recordCacheMetric('index_flush', { delta: 1 });
    } catch {
      dirty = true;
    }
  });
  return flushChain;
}

/** True when the persisted index existed but could not be read on this launch. */
export function didIndexLoadFail(): boolean {
  return loadFailed;
}

export function getIndexEntry(namespace: string, key: string): IndexEntry | undefined {
  return map.get(idxKey(namespace, key));
}

export function upsertIndexFromMeta(meta: CacheEntryMeta): void {
  map.set(idxKey(meta.namespace, meta.key), metaToIndexEntry(meta));
  scheduleFlush();
}

/** Record a read: bumps lastAccessedAt/accessCount in the in-memory index. */
export function touchIndex(namespace: string, key: string): void {
  const e = map.get(idxKey(namespace, key));
  if (!e) return;
  e.lastAccessedAt = now();
  e.accessCount = (e.accessCount ?? 0) + 1;
  // Mark dirty without a timer: reads alone never rewrite the index; the next write-driven
  // or AppState-background flush carries access times (losing a few on crash is acceptable).
  dirty = true;
}

export function removeIndexEntry(namespace: string, key: string): void {
  if (map.delete(idxKey(namespace, key))) scheduleFlush();
}

export function removeIndexEntries(entries: Array<{ namespace: string; key: string }>): void {
  let changed = false;
  for (const e of entries) changed = map.delete(idxKey(e.namespace, e.key)) || changed;
  if (changed) scheduleFlush();
}

export function getIndexEntries(namespace?: string): IndexEntry[] {
  const all = [...map.values()];
  return namespace ? all.filter((e) => e.namespace === namespace) : all;
}

export function indexSize(): number {
  return map.size;
}

/**
 * Drop the in-memory index and any pending flush. With `persistedCleared`, the index is
 * treated as loaded-empty (caller already removed the persisted copy); otherwise it reloads.
 */
export function resetIndex(persistedCleared: boolean): void {
  generation++;
  map.clear();
  dirty = false;
  loadFailed = false;
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  loadPromise = persistedCleared ? Promise.resolve() : null;
}
