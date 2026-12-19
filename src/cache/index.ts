/**
 * Cache module - backward-compatible facade over the new policy-driven cache.
 * Runs legacy migration on first use.
 */

import * as cacheService from './cacheService';
import { migrateAnitoerKeysIfNeeded } from './migration/migrateAnitoerKeys';
import { migrateIfNeeded } from './migration/migrateLegacyCache';
import { cleanupPersistentCache } from './persistent/eviction';
import { initCacheMetrics } from './metrics';
import { ensureIndexLoaded, getIndexEntries } from './persistent/cacheIndex';
import { installCacheLifecycle } from './persistent/lifecycle';
import type { CacheContext, CacheStatus } from './types';

// Re-export bucket type for compatibility
export type CacheBucket =
  | 'ANILIST_MEDIA'
  | 'ANILIST_FEED'
  | 'ANILIST_GENRE_PAGE'
  | 'SLUG_CACHE'
  | 'ANILIST_CHARACTERS'
  | 'ANILIST_REVIEWS'
  | 'ANILIST_RECOMMENDATIONS'
  | 'KITSU_EPISODES_PAGE'
  | 'MAL_FORUM_TOPIC'
  | 'MAL_FORUM_TOPIC_PAGE'
  | 'JIKAN_FORUM_LIST'
  | 'ANILIST_LIST_PAGE'
  | 'ANILIST_CALENDAR'
  | 'ANILIST_SEARCH'
  | 'ANILIST_DISCOVERY_RECS'
  | 'ANILIST_TRENDING_SUGGEST'
  | 'ANILIST_REVIEW_BODY'
  | 'DISCOVER_SEED_RECS'
  | 'DISCOVER_POOL_PAGE'
  | 'EPISODE_TOPIC_MAP'
  | 'PROVIDER_SHOW_MAP'
  | 'KITSU_ID_MAP'
  | 'KITSU_EPISODE_PAGE';

export interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
  expiresAt?: number;
}

export const HOME_FEED_TTL_MS = 30 * 60 * 1000;

let migrationPromise: Promise<boolean> | null = null;

async function ensureMigration(): Promise<void> {
  if (!migrationPromise) {
    migrationPromise = (async () => {
      installCacheLifecycle();
      await migrateAnitoerKeysIfNeeded();
      await initCacheMetrics();
      const migrated = await migrateIfNeeded();
      cleanupPersistentCache().catch(() => {});
      return migrated;
    })();
  }
  await migrationPromise;
}

/** Explicit startup init (metrics hydrate, legacy migration, launch eviction, lifecycle). Idempotent. */
export async function initCache(): Promise<void> {
  await ensureMigration();
}

/**
 * Backward-compatible get: returns data or null.
 * @deprecated Returns data for fresh, stale AND expired entries alike (no revalidation).
 * Use getWithStatus, or cachedQuery / useCachedQuery from '@/cache/query'.
 */
export async function get<K extends CacheBucket>(
  bucket: K,
  key: string
): Promise<unknown | null> {
  await ensureMigration();
  const result = await cacheService.get(bucket, key);
  if (!result.hit) return null;
  return result.data;
}

/**
 * Status-aware get. `status` is 'fresh' | 'stale' | 'expired' | 'immutable' | 'negative' | 'miss'.
 * Callers that only want servable-without-request data should check
 * `status === 'fresh' || status === 'immutable'`.
 */
export async function getWithStatus<T = unknown>(
  bucket: CacheBucket,
  key: string,
  context?: CacheContext
): Promise<{ data: T | null; status: CacheStatus | 'miss'; shouldRevalidate: boolean }> {
  await ensureMigration();
  const result = await cacheService.get<T>(bucket, key, context);
  if (!result.hit) return { data: null, status: 'miss', shouldRevalidate: false };
  return {
    data: result.data as T | null,
    status: result.status,
    shouldRevalidate: result.shouldRevalidate,
  };
}

/** Backward-compatible set. ttlMs ignored (policy-driven). Pass context for policy-aware TTL. */
export async function set<K extends CacheBucket>(
  bucket: K,
  key: string,
  data: unknown,
  _ttlMs?: number,
  context?: CacheContext
): Promise<void> {
  await ensureMigration();
  await cacheService.set(bucket, key, data, context);
}

/** Backward-compatible setMany. */
export async function setMany<K extends CacheBucket>(
  bucket: K,
  entries: Record<string, { data: unknown; ttlMs?: number }>
): Promise<void> {
  await ensureMigration();
  await cacheService.setMany(
    Object.entries(entries).map(([key, v]) => ({ namespace: bucket, key, data: v.data }))
  );
}

/** Backward-compatible getBucket. Returns old CacheEntry shape. */
export async function getBucket<K extends CacheBucket>(
  bucket: K
): Promise<Record<string, CacheEntry<unknown>>> {
  await ensureMigration();
  await ensureIndexLoaded();
  const index = getIndexEntries(bucket);
  const result: Record<string, CacheEntry<unknown>> = {};
  for (const e of index) {
    const entry = await cacheService.get(bucket, e.key);
    if (entry.hit && entry.data != null) {
      result[e.key] = {
        data: entry.data,
        fetchedAt: entry.meta?.fetchedAt ?? Date.now(),
        expiresAt: entry.meta?.hardExpiresAt,
      };
    }
  }
  return result;
}

/** Backward-compatible remove. */
export async function remove<K extends CacheBucket>(
  bucket: K,
  key: string
): Promise<void> {
  await ensureMigration();
  await cacheService.remove(bucket, key);
}

/** Backward-compatible clearBuckets. Omit = clear all. */
export async function clearBuckets(buckets?: CacheBucket[]): Promise<void> {
  await ensureMigration();
  if (buckets) {
    for (const b of buckets) await cacheService.clearNamespace(b);
  } else {
    await cacheService.clearAllCaches();
  }
}

/** New: clear response caches only (not entity store, not streaming pick). */
export async function clearResponseCachesOnly(): Promise<void> {
  await ensureMigration();
  const discovery = [
    'ANILIST_FEED', 'ANILIST_MEDIA', 'ANILIST_GENRE_PAGE', 'ANILIST_CHARACTERS',
    'ANILIST_REVIEWS', 'ANILIST_RECOMMENDATIONS', 'KITSU_EPISODES_PAGE',
    'MAL_FORUM_TOPIC', 'MAL_FORUM_TOPIC_PAGE', 'JIKAN_FORUM_LIST', 'EPISODE_TOPIC_MAP',
    'ANIME_MEDIA_STABLE', 'ANIME_MEDIA_VOLATILE',
    'ANILIST_LIST_PAGE', 'ANILIST_CALENDAR', 'ANILIST_SEARCH', 'ANILIST_REVIEW_BODY',
    'KITSU_EPISODE_PAGE', 'DISCOVER_SEED_RECS', 'DISCOVER_POOL_PAGE',
  ];
  for (const ns of discovery) await cacheService.clearNamespace(ns);
}

/** New: clear streaming-related caches only. */
export async function clearStreamingCachesOnly(): Promise<void> {
  await ensureMigration();
  await cacheService.clearNamespace('STREAMING_SERIES');
  await cacheService.clearNamespace('SLUG_CACHE');
  await cacheService.clearNamespace('PROVIDER_SHOW_MAP');
  // Legacy namespaces from older versions (policies removed; stale persisted entries may remain).
  for (const ns of ['SLUG_RESOLUTION', 'STREAMING_PICK_PREFERENCE', 'STREAM_PLAYBACK']) {
    await cacheService.clearNamespace(ns);
  }
}

/** New: clear discovery caches (home feed, etc.) only. */
export async function clearDiscoveryCachesOnly(): Promise<void> {
  await ensureMigration();
  await cacheService.clearNamespace('ANILIST_FEED');
  await cacheService.clearNamespace('ANILIST_GENRE_PAGE');
  await cacheService.clearNamespace('ANILIST_LIST_PAGE');
  await cacheService.clearNamespace('ANILIST_CALENDAR');
  await cacheService.clearNamespace('ANILIST_SEARCH');
  await cacheService.clearNamespace('ANILIST_DISCOVERY_RECS');
  await cacheService.clearNamespace('ANILIST_TRENDING_SUGGEST');
  await cacheService.clearNamespace('DISCOVER_SEED_RECS');
  await cacheService.clearNamespace('DISCOVER_POOL_PAGE');
}

export { getAnimeMedia, setAnimeMedia } from './animeMediaCache';
export { flushIndex } from './persistent/cacheIndex';
export { setMany as setManyEntries } from './cacheService';
export type { SetManyItem } from './cacheService';
