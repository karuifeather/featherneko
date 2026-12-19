/**
 * Central cache service. Orchestrates memory + persistent layers and subscriber notify.
 * For fetch-through reads use cachedQuery / useCachedQuery (src/cache/query).
 */

import type {
  CacheContext,
  CacheEntry,
  CacheEntryMeta,
  CacheReadResult,
  CacheSetOptions,
} from './types';
import { MemoryCache } from './memory/memoryCache';
import {
  getFromResponseCache,
  buildEntry,
  writeResponseEntry,
  writeResponseEntries,
  updateIndexTiming,
  setNegativeToResponseCache,
  removeFromResponseCache,
  clearResponseCacheNamespace,
} from './persistent/responseCache';
import {
  ensureIndexLoaded,
  getIndexEntry,
  resetIndex,
  touchIndex,
  flushIndex,
} from './persistent/cacheIndex';
import { installCacheLifecycle } from './persistent/lifecycle';
import { resolvePolicy } from './policyEngine';
import { evaluateCacheStatus } from './utils/cacheStatus';
import { now } from './utils/clock';
import { clearCoalescer } from './revalidation/requestCoalescer';
import { clearRevalidating } from './revalidation/revalidator';
import { backgroundRevalidationBlock } from './query/sourceGate';
import { notify, clearSubscribers } from './query/subscribe';
import { cacheLog } from './utils/logger';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { META_INDEX_KEY, ENTRY_PREFIX } from './keys';
import { recordCacheMetric } from './metrics';

/** Decoded entries held in memory; a home load alone writes ~500 (media stable + volatile). */
const memory = new MemoryCache(1000);

function init(): void {
  installCacheLifecycle();
}

function withAccess(meta: CacheEntryMeta): CacheEntryMeta {
  return { ...meta, lastAccessedAt: now(), accessCount: (meta.accessCount ?? 0) + 1 };
}

function isMemoryOnly(namespace: string): boolean {
  return resolvePolicy(namespace).storageTier === 'memory';
}

/** Synchronous memory-only read (no IO, no metrics). For instant first render. */
export function peek<T>(namespace: string, key: string): CacheReadResult<T> | null {
  const e = memory.get(namespace, key);
  if (!e) return null;
  const status = evaluateCacheStatus(e.meta, e.data);
  if (status === 'broken') return null;
  if (status === 'expired' && isMemoryOnly(namespace)) return null;
  return {
    hit: true,
    status,
    data: e.data as T | null,
    meta: e.meta,
    shouldRevalidate: status === 'stale' || status === 'expired',
  };
}

/**
 * Status-aware read. Returns data for fresh, stale and expired entries alike; callers must
 * look at `status`. `shouldRevalidate` is true for stale/expired when background
 * revalidation is allowed and the source is usable.
 */
export async function get<T>(
  namespace: string,
  key: string,
  context?: CacheContext | null,
  /** quiet: internal read (merge-before-write): no hit/miss metrics, no LRU touch, no promotion. */
  readOpts?: { quiet?: boolean }
): Promise<CacheReadResult<T>> {
  init();
  const quiet = readOpts?.quiet === true;
  const metric: typeof recordCacheMetric = (...a) => {
    if (!quiet) recordCacheMetric(...a);
  };
  const policy = resolvePolicy(namespace, context);

  const computeShouldRevalidate = (status: string) =>
    (status === 'stale' || status === 'expired') &&
    policy.revalidationMode === 'background' &&
    backgroundRevalidationBlock(policy.source) == null;

  if (policy.memoryEnabled || policy.storageTier === 'memory') {
    const memEntry = memory.get(namespace, key);
    if (memEntry) {
      const status = evaluateCacheStatus(memEntry.meta, memEntry.data);
      if (policy.storageTier === 'memory' && status === 'expired') {
        memory.remove(namespace, key);
        metric('cache_miss', { namespace });
        return { hit: false, status: 'broken', data: null, shouldRevalidate: false };
      }
      const meta = quiet ? memEntry.meta : withAccess(memEntry.meta);
      if (!quiet) {
        memory.set({ ...memEntry, meta });
        touchIndex(namespace, key);
      }
      const shouldRevalidate = computeShouldRevalidate(status);
      metric('memory_hit', { namespace, source: policy.source });
      if (status === 'stale') metric('stale_hit', { namespace });
      cacheLog('hit', status, namespace, key, shouldRevalidate ? '-> revalidate' : '');
      return { hit: true, status, data: memEntry.data as T | null, meta, shouldRevalidate };
    }
    if (policy.storageTier === 'memory') {
      metric('cache_miss', { namespace });
      return { hit: false, status: 'broken', data: null, shouldRevalidate: false };
    }
  }

  const t0 = now();
  const { entry, status } = await getFromResponseCache<T>(namespace, key, context);
  const dur = now() - t0;
  if (!entry) {
    if (status === 'negative') {
      metric('negative_hit', { namespace });
      return { hit: true, status: 'negative', data: null, meta: undefined, shouldRevalidate: false };
    }
    metric('cache_miss', { namespace });
    cacheLog('miss', namespace, key);
    return { hit: false, status: 'broken', data: null, shouldRevalidate: false };
  }

  if (!quiet) touchIndex(namespace, key);
  const meta = quiet ? entry.meta : withAccess(entry.meta);
  if (policy.memoryEnabled && !quiet) memory.set({ ...entry, meta } as CacheEntry<unknown>);

  const shouldRevalidate = computeShouldRevalidate(status);
  metric('persistent_hit', { namespace, source: policy.source, durationMs: dur });
  if (status === 'stale') metric('stale_hit', { namespace });
  cacheLog('hit', status, namespace, key, shouldRevalidate ? '-> revalidate' : '');
  return { hit: true, status, data: entry.data as T | null, meta, shouldRevalidate };
}

/** Alias of get: status-aware read. */
export const getWithStatus = get;

function previousContentHash(namespace: string, key: string): string | undefined {
  return memory.get(namespace, key)?.meta.contentHash ?? getIndexEntry(namespace, key)?.contentHash;
}

async function commit<T>(entry: CacheEntry<T>, silent?: boolean): Promise<void> {
  const { namespace, key } = entry.meta;
  const policy = resolvePolicy(namespace);
  const prevHash = previousContentHash(namespace, key);
  if (policy.storageTier !== 'memory') await writeResponseEntry(entry as CacheEntry<unknown>);
  if (policy.memoryEnabled || policy.storageTier === 'memory') {
    memory.set(entry as CacheEntry<unknown>);
  }
  if (!silent && (prevHash == null || prevHash !== entry.meta.contentHash)) {
    notify(namespace, key, entry.data, entry.meta);
  }
}

/**
 * Write an entry. Expiry comes from (in order) per-call options.expiryFrom, policy.expiryFrom,
 * then context TTLs (jittered). Immutability is derived from context, never copied from the
 * base policy. Subscribers are notified only if the content hash changed.
 */
export async function set<T>(
  namespace: string,
  key: string,
  data: T,
  context?: CacheContext | null,
  overrides?: Partial<CacheEntryMeta>,
  options?: CacheSetOptions<T>
): Promise<void> {
  init();
  await ensureIndexLoaded();
  recordCacheMetric('cache_write', { namespace });
  const entry = buildEntry({ namespace, key, data, context, overrides, options });
  await commit(entry, options?.silent);
}

export interface SetManyItem<T = unknown> {
  namespace: string;
  key: string;
  data: T;
  context?: CacheContext | null;
  overrides?: Partial<CacheEntryMeta>;
  options?: CacheSetOptions<T>;
}

/**
 * Batched write: one storage multiSet and one (debounced) index flush for all items.
 * Use for bulk entity writes (e.g. home feed's per-media writes).
 */
export async function setMany(items: SetManyItem[]): Promise<void> {
  if (items.length === 0) return;
  init();
  await ensureIndexLoaded();
  const entries = items.map((it) => buildEntry(it));
  const prevHashes = entries.map((e) => previousContentHash(e.meta.namespace, e.meta.key));
  const persisted = entries.filter((e) => resolvePolicy(e.meta.namespace).storageTier !== 'memory');
  await writeResponseEntries(persisted);
  entries.forEach((e, i) => {
    const policy = resolvePolicy(e.meta.namespace);
    recordCacheMetric('cache_write', { namespace: e.meta.namespace });
    if (policy.memoryEnabled || policy.storageTier === 'memory') memory.set(e);
    if (!items[i].options?.silent && (prevHashes[i] == null || prevHashes[i] !== e.meta.contentHash)) {
      notify(e.meta.namespace, e.meta.key, e.data, e.meta);
    }
  });
}

/**
 * Update timing meta (soft/hard expiry, ttlMultiplier, unchangedCount, validator...) without
 * rewriting the body: memory copy + index only. Used for 304s and unchanged revalidations.
 * The index overlays newer timing onto the disk copy on the next persistent read.
 */
export function updateEntryTiming<T>(entry: CacheEntry<T>, patch: Partial<CacheEntryMeta>): CacheEntry<T> {
  const meta: CacheEntryMeta = { ...entry.meta, ...patch, updatedAt: now() };
  const next = { meta, data: entry.data };
  const policy = resolvePolicy(meta.namespace);
  if (policy.memoryEnabled || policy.storageTier === 'memory') memory.set(next as CacheEntry<unknown>);
  if (policy.storageTier !== 'memory') updateIndexTiming(meta);
  return next;
}

/** Persist an already-built entry (used by cachedQuery for validator changes). */
export async function writeEntry<T>(entry: CacheEntry<T>, silent?: boolean): Promise<void> {
  init();
  await ensureIndexLoaded();
  recordCacheMetric('cache_write', { namespace: entry.meta.namespace });
  await commit(entry, silent);
}

export async function setNegative(
  namespace: string,
  key: string,
  reason?: string,
  context?: CacheContext | null
): Promise<void> {
  init();
  recordCacheMetric('negative_write', { namespace });
  memory.remove(namespace, key);
  if (isMemoryOnly(namespace)) return;
  await setNegativeToResponseCache(namespace, key, reason, context);
}

export async function remove(namespace: string, key: string): Promise<void> {
  memory.remove(namespace, key);
  if (isMemoryOnly(namespace)) return;
  await removeFromResponseCache(namespace, key);
}

export async function clearNamespace(namespace: string): Promise<void> {
  memory.clearNamespace(namespace);
  if (isMemoryOnly(namespace)) return;
  await clearResponseCacheNamespace(namespace);
}

export async function clearAllCaches(): Promise<void> {
  memory.clear();
  await flushIndex().catch(() => {});
  resetIndex(true);
  const keys = await AsyncStorage.getAllKeys();
  const toRemove = keys.filter((k) => k === META_INDEX_KEY || k.startsWith(ENTRY_PREFIX + ':'));
  if (toRemove.length) await AsyncStorage.multiRemove(toRemove);
  cacheLog('cleared all');
}

export { flushIndex };

/** Tests: drop all in-process state (memory, index, coalescer, revalidating set, subscribers). */
export function resetCacheStateForTests(): void {
  memory.clear();
  resetIndex(false);
  clearCoalescer();
  clearRevalidating();
  clearSubscribers();
}
