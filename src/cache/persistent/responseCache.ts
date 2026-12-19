/**
 * Persistent response cache. Reads/writes through per-entry storage; index lives in memory
 * (see cacheIndex.ts) and is flushed write-behind.
 */

import type {
  CacheEntry,
  CacheEntryMeta,
  CacheContext,
  CacheSetOptions,
} from '../types';
import { resolvePolicy, computeEntryExpiry } from '../policyEngine';
import { evaluateCacheStatus } from '../utils/cacheStatus';
import { now } from '../utils/clock';
import { hashKey } from '../utils/hashing';
import { safeStringify } from '../utils/serialization';
import {
  ensureIndexLoaded,
  getCacheStorage,
  getIndexEntry,
  getIndexEntries,
  indexSize,
  removeIndexEntries,
  removeIndexEntry,
  upsertIndexFromMeta,
} from './cacheIndex';
import { cacheLog } from '../utils/logger';
import { runIndexEviction, GLOBAL_MAX_ENTRIES } from './eviction';

/** Write-path eviction only once clearly over the global cap, and at most every 5 min. */
const CLEANUP_THRESHOLD = GLOBAL_MAX_ENTRIES + 100;
const CLEANUP_MIN_INTERVAL_MS = 5 * 60 * 1000;
let cleanupScheduled = false;
let lastCleanupAt = 0;

function maybeScheduleCleanup(): void {
  if (cleanupScheduled || indexSize() <= CLEANUP_THRESHOLD) return;
  if (now() - lastCleanupAt < CLEANUP_MIN_INTERVAL_MS) return;
  cleanupScheduled = true;
  lastCleanupAt = now();
  setTimeout(() => {
    // No forced flush: the debounced write-behind persists the result.
    runIndexEviction({ flush: false })
      .catch(() => {})
      .finally(() => {
        cleanupScheduled = false;
      });
  }, 0);
}

/** Cheap change-detection hash of a payload. */
export function contentHashOf(data: unknown): string | undefined {
  try {
    const s = safeStringify(data);
    if (s == null) return undefined;
    return `${hashKey(s)}.${s.length}`;
  } catch {
    return undefined;
  }
}

function stripUndefined<T extends object>(o: T | undefined): Partial<T> {
  if (!o) return {};
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

/**
 * Overlay timing meta from the index when it is at least as recent as the disk copy.
 * Backoff and 304 refreshes update only memory + index (no body rewrite), so the
 * disk entry's softExpiresAt can be older than the index's.
 */
function overlayIndexTiming(meta: CacheEntryMeta): CacheEntryMeta {
  const idx = getIndexEntry(meta.namespace, meta.key);
  if (!idx) return meta;
  const merged: CacheEntryMeta = {
    ...meta,
    lastAccessedAt: Math.max(meta.lastAccessedAt ?? 0, idx.lastAccessedAt ?? 0),
    accessCount: Math.max(meta.accessCount ?? 0, idx.accessCount ?? 0),
  };
  if ((idx.updatedAt ?? 0) >= (meta.updatedAt ?? 0) && idx.updatedAt != null) {
    merged.softExpiresAt = idx.softExpiresAt;
    merged.hardExpiresAt = idx.hardExpiresAt;
    merged.immutable = idx.immutable;
    merged.updatedAt = idx.updatedAt;
    if (idx.fetchedAt != null) merged.fetchedAt = idx.fetchedAt;
    if (idx.ttlMultiplier != null) merged.ttlMultiplier = idx.ttlMultiplier;
    if (idx.unchangedCount != null) merged.unchangedCount = idx.unchangedCount;
  }
  return merged;
}

export async function getFromResponseCache<T>(
  namespace: string,
  key: string,
  _context?: CacheContext | null
): Promise<{ entry: CacheEntry<T> | null; status: ReturnType<typeof evaluateCacheStatus> }> {
  await ensureIndexLoaded();
  const raw = await getCacheStorage().get(namespace, key);
  if (!raw) return { entry: null, status: 'broken' };
  if (!getIndexEntry(namespace, key)) {
    // Adopt an entry the index lost (crash before flush) so it can be counted and evicted.
    upsertIndexFromMeta(raw.meta);
  }
  const meta = overlayIndexTiming(raw.meta);
  const entry = { meta, data: raw.data } as CacheEntry<T>;
  const status = evaluateCacheStatus(meta, raw.data);
  if (status === 'negative') return { entry: null, status };
  return { entry, status };
}

export interface BuildEntryInput<T> {
  namespace: string;
  key: string;
  data: T;
  context?: CacheContext | null;
  overrides?: Partial<CacheEntryMeta>;
  options?: CacheSetOptions<T>;
}

/** Build a complete entry (meta computed from policy + context + data). Pure; no IO. */
export function buildEntry<T>(input: BuildEntryInput<T>): CacheEntry<T> {
  const { namespace, key, data, context, options } = input;
  const policy = resolvePolicy(namespace, context);
  const n = now();
  const expiry = computeEntryExpiry(policy, context, data, n, {
    expiryFrom: options?.expiryFrom,
    jitter: options?.jitter,
    ttlMultiplier: options?.ttlMultiplier,
  });

  const meta: CacheEntryMeta = {
    namespace,
    key,
    version: 1,
    createdAt: n,
    updatedAt: n,
    fetchedAt: n,
    lastAccessedAt: n,
    accessCount: 0,
    softExpiresAt: expiry.softExpiresAt,
    hardExpiresAt: expiry.hardExpiresAt,
    immutable: expiry.immutable,
    negative: false,
    source: policy.source,
    contentHash: input.overrides?.contentHash ?? contentHashOf(data),
    ttlMultiplier: options?.ttlMultiplier ?? 1,
    unchangedCount: 0,
    ...stripUndefined(input.overrides),
  };
  return { meta, data };
}

/** Persist one entry: index upsert first (in memory), then the body. */
export async function writeResponseEntry(entry: CacheEntry<unknown>): Promise<void> {
  await ensureIndexLoaded();
  upsertIndexFromMeta(entry.meta);
  await getCacheStorage().set(entry);
  maybeScheduleCleanup();
}

/** Persist many entries in one storage round trip and one (debounced) index flush. */
export async function writeResponseEntries(entries: CacheEntry<unknown>[]): Promise<void> {
  if (entries.length === 0) return;
  await ensureIndexLoaded();
  for (const e of entries) upsertIndexFromMeta(e.meta);
  await getCacheStorage().setMany(entries);
  maybeScheduleCleanup();
}

/** Update timing meta (soft/hard/multiplier/...) in the index only; body untouched. */
export function updateIndexTiming(meta: CacheEntryMeta): void {
  upsertIndexFromMeta(meta);
}

/** Legacy entry point (migration). Builds and persists one entry. */
export async function setToResponseCache<T>(
  namespace: string,
  key: string,
  data: T,
  context?: CacheContext | null,
  overrides?: Partial<CacheEntryMeta>,
  options?: CacheSetOptions<T>
): Promise<CacheEntry<T>> {
  const entry = buildEntry({ namespace, key, data, context, overrides, options });
  await writeResponseEntry(entry as CacheEntry<unknown>);
  return entry;
}

export function buildNegativeEntry(
  namespace: string,
  key: string,
  reason?: string,
  context?: CacheContext | null
): CacheEntry<null> {
  const policy = resolvePolicy(namespace, context);
  const n = now();
  return {
    meta: {
      namespace,
      key,
      version: 1,
      createdAt: n,
      updatedAt: n,
      fetchedAt: n,
      lastAccessedAt: n,
      accessCount: 0,
      hardExpiresAt: n + policy.effectiveNegativeTtlMs,
      negative: true,
      source: policy.source,
      context: reason ? { reason } : undefined,
    },
    data: null,
  };
}

export async function setNegativeToResponseCache(
  namespace: string,
  key: string,
  reason?: string,
  context?: CacheContext | null
): Promise<void> {
  const entry = buildNegativeEntry(namespace, key, reason, context);
  await writeResponseEntry(entry);
  cacheLog('negative set', namespace, key);
}

export async function removeFromResponseCache(namespace: string, key: string): Promise<void> {
  await ensureIndexLoaded();
  removeIndexEntry(namespace, key);
  await getCacheStorage().remove(namespace, key);
}

export async function clearResponseCacheNamespace(namespace: string): Promise<void> {
  await ensureIndexLoaded();
  const s = getCacheStorage();
  const entries = getIndexEntries(namespace);
  removeIndexEntries(entries);
  await s.removeStorageKeys(entries.map((e) => s.storageKeyFor(e.namespace, e.hashedKey)));
  // Also drop bodies the index lost track of.
  const prefix = s.storageKeyFor(namespace, '');
  const stray = (await s.listEntryStorageKeys()).filter((k) => k.startsWith(prefix));
  await s.removeStorageKeys(stray);
  cacheLog('cleared namespace', namespace);
}
