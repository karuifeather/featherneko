/**
 * Persistent cache eviction: remove broken, orphaned, expired, and low-value entries.
 * Operates on the in-memory index (cacheIndex.ts); never reads entry bodies.
 */

import type { IndexEntry } from '../storage/cacheStorage';
import { now } from '../utils/clock';
import { hashKey } from '../utils/hashing';
import { cacheLog } from '../utils/logger';
import { recordCacheMetric } from '../metrics/cacheMetrics';
import { POLICIES, LRU_EXEMPT_NAMESPACES } from '../policies';
import {
  ensureIndexLoaded,
  flushIndex,
  getCacheStorage,
  getIndexEntries,
  metaToIndexEntry,
  removeIndexEntries,
  upsertIndexFromMeta,
} from './cacheIndex';
import { ENTRY_PREFIX } from '../keys';

export const GLOBAL_MAX_ENTRIES = 8000;
const NAMESPACE_MAX = 1500;
const BROKEN_GRACE_MS = 30 * 1000;

/** Legacy namespaces no longer in POLICIES but possibly still on disk. */
const LEGACY_NAMESPACES = [
  'HOME_FEED',
  'EPISODE_ENTITY',
  'STREAM_PLAYBACK',
  'SLUG_RESOLUTION',
];

/**
 * Namespaces eviction manages: every persisted policy namespace plus legacy ones.
 * Derived from POLICIES so new namespaces are never forgotten.
 */
export const EVICTABLE_NAMESPACES: ReadonlySet<string> = new Set([
  ...Object.values(POLICIES)
    .filter((p) => p.storageTier !== 'memory')
    .map((p) => p.namespace),
  ...LEGACY_NAMESPACES,
]);

async function removeEntries(entries: IndexEntry[]): Promise<void> {
  if (entries.length === 0) return;
  const s = getCacheStorage();
  removeIndexEntries(entries);
  await s.removeStorageKeys(entries.map((e) => s.storageKeyFor(e.namespace, e.hashedKey)));
}

function isPastHard(e: IndexEntry, n: number): boolean {
  const hard = e.hardExpiresAt ?? 0;
  return hard > 0 && n > hard;
}

export async function evictExpiredEntries(): Promise<number> {
  await ensureIndexLoaded();
  const n = now();
  // Immutable entries are bounded by their hard TTL too (e.g. ANIME_MEDIA_STABLE 1y).
  const toRemove = getIndexEntries().filter(
    (e) => EVICTABLE_NAMESPACES.has(e.namespace) && isPastHard(e, n)
  );
  await removeEntries(toRemove);
  if (toRemove.length) {
    recordCacheMetric('eviction_expired', { delta: toRemove.length });
    cacheLog('evicted expired', toRemove.length);
  }
  return toRemove.length;
}

function byLeastRecentlyUsed(a: IndexEntry, b: IndexEntry): number {
  return (a.lastAccessedAt ?? 0) - (b.lastAccessedAt ?? 0);
}

export async function enforceNamespaceLimits(namespace: string): Promise<number> {
  if (LRU_EXEMPT_NAMESPACES.has(namespace)) return 0;
  await ensureIndexLoaded();
  const entries = getIndexEntries(namespace);
  const max = POLICIES[namespace]?.maxEntries ?? NAMESPACE_MAX;
  if (entries.length <= max) return 0;
  const toRemove = [...entries].sort(byLeastRecentlyUsed).slice(0, entries.length - max);
  await removeEntries(toRemove);
  recordCacheMetric('eviction_namespace_limit', { namespace, delta: toRemove.length });
  cacheLog('evicted namespace overlimit', namespace, toRemove.length);
  return toRemove.length;
}

export async function enforceGlobalPersistentLimits(): Promise<number> {
  await ensureIndexLoaded();
  const candidates = getIndexEntries().filter(
    (e) => EVICTABLE_NAMESPACES.has(e.namespace) && !LRU_EXEMPT_NAMESPACES.has(e.namespace)
  );
  if (candidates.length <= GLOBAL_MAX_ENTRIES) return 0;
  const toRemove = [...candidates]
    .sort(byLeastRecentlyUsed)
    .slice(0, candidates.length - GLOBAL_MAX_ENTRIES);
  await removeEntries(toRemove);
  recordCacheMetric('eviction_global_limit', { delta: toRemove.length });
  cacheLog('evicted global overlimit', toRemove.length);
  return toRemove.length;
}

/** Namespace part of a raw entry storage key (`<prefix>:<namespace>:<hash>`), or null. */
function namespaceOfStorageKey(storageKey: string): string | null {
  const rest = storageKey.slice(ENTRY_PREFIX.length + 1);
  const i = rest.lastIndexOf(':');
  return i > 0 ? rest.slice(0, i) : null;
}

/**
 * Orphans in managed namespaces are re-adopted when their body is readable and not past its
 * hard expiry; the rest are deleted. An index that failed to load (or lost entries to a crash
 * before its write-behind flush) therefore never costs the cached bodies.
 */
async function adoptOrDeleteOrphans(orphaned: string[]): Promise<{ adopted: number; deleted: number }> {
  const s = getCacheStorage();
  const n = now();
  const toDelete: string[] = [];
  const candidates: string[] = [];
  for (const k of orphaned) {
    const ns = namespaceOfStorageKey(k);
    if (ns != null && EVICTABLE_NAMESPACES.has(ns)) candidates.push(k);
    else toDelete.push(k);
  }
  let adopted = 0;
  if (candidates.length) {
    const entries = await s.getEntriesByStorageKeys(candidates);
    entries.forEach((entry, i) => {
      const meta = entry?.meta;
      const valid =
        meta != null &&
        typeof meta.key === 'string' &&
        s.storageKeyFor(meta.namespace, hashKey(meta.key)) === candidates[i] &&
        !isPastHard(metaToIndexEntry(meta), n);
      if (valid) {
        upsertIndexFromMeta(meta);
        adopted++;
      } else {
        toDelete.push(candidates[i]);
      }
    });
  }
  if (toDelete.length) await s.removeStorageKeys(toDelete);
  return { adopted, deleted: toDelete.length };
}

/**
 * Key-set sweep:
 * - broken: index entries whose body is missing -> dropped from the index;
 * - orphaned: stored bodies missing from the index -> re-adopted if valid, else deleted
 *   (only orphan bodies are read; normally there are none).
 */
export async function sweepOrphans(): Promise<{ broken: number; orphaned: number; adopted: number }> {
  await ensureIndexLoaded();
  const s = getCacheStorage();
  const sweepStart = now();
  const stored = await s.listEntryStorageKeys();
  const storedSet = new Set(stored);
  // Snapshot the index after listing keys: an entry written meanwhile is already indexed
  // (writes upsert the index before the body), so it is never mistaken for an orphan.
  const index = getIndexEntries();
  const expected = new Set<string>();
  const broken: IndexEntry[] = [];
  for (const e of index) {
    const sk = s.storageKeyFor(e.namespace, e.hashedKey);
    expected.add(sk);
    // Only call an entry broken if it was not (re)written around the sweep: its body
    // may still be in flight.
    const recent = (e.updatedAt ?? 0) >= sweepStart - BROKEN_GRACE_MS;
    if (!storedSet.has(sk) && !recent) broken.push(e);
  }
  const orphanKeys = stored.filter((k) => !expected.has(k));
  if (broken.length) {
    removeIndexEntries(broken);
    recordCacheMetric('eviction_broken', { delta: broken.length });
  }
  const { adopted, deleted } = orphanKeys.length
    ? await adoptOrDeleteOrphans(orphanKeys)
    : { adopted: 0, deleted: 0 };
  if (deleted) recordCacheMetric('eviction_orphaned', { delta: deleted });
  if (adopted) recordCacheMetric('index_orphans_adopted', { delta: adopted });
  if (broken.length || orphanKeys.length) {
    cacheLog('swept broken/orphaned/adopted', broken.length, deleted, adopted);
  }
  return { broken: broken.length, orphaned: deleted, adopted };
}

/** @deprecated use sweepOrphans (kept for compatibility). */
export async function evictBrokenEntries(): Promise<number> {
  const r = await sweepOrphans();
  return r.broken + r.orphaned;
}

/** Index-only eviction (expired + limits). Cheap; safe on AppState background. */
export async function runIndexEviction(
  opts: { flush?: boolean } = {}
): Promise<{ expired: number; namespace: number; global: number }> {
  const expired = await evictExpiredEntries();
  let namespace = 0;
  const present = new Set(getIndexEntries().map((e) => e.namespace));
  for (const ns of present) namespace += await enforceNamespaceLimits(ns);
  const global = await enforceGlobalPersistentLimits();
  if (opts.flush !== false) await flushIndex();
  return { expired, namespace, global };
}

let cleanupInFlight: Promise<{
  broken: number;
  expired: number;
  namespace: number;
  global: number;
}> | null = null;

/**
 * Full cleanup: broken/orphaned sweep, then expired, namespace limits, global limits.
 * Call on app start / foreground. Concurrent calls share one run.
 */
export function cleanupPersistentCache(): Promise<{
  broken: number;
  expired: number;
  namespace: number;
  global: number;
}> {
  if (cleanupInFlight) return cleanupInFlight;
  cleanupInFlight = (async () => {
    const swept = await sweepOrphans();
    const r = await runIndexEviction();
    return { broken: swept.broken + swept.orphaned, ...r };
  })().finally(() => {
    cleanupInFlight = null;
  });
  return cleanupInFlight;
}
