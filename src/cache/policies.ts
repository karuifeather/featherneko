/**
 * Central policy registry. Defines cache behavior by namespace.
 * Policy engine resolves effective values based on runtime context.
 *
 * TTLs are long by design:
 * the app is reading material to browse while watching, not a live feed. Content a user opened is
 * not refetched for days; only airing data (next episode, newest episode page) tracks air times. Every persistent namespace has a
 * base softTtlMs/hardTtlMs used when the caller passes no context (conservative: airing values).
 * Immutability is never set on a base policy that also needs airing TTLs; it is derived from
 * context at write time (immutableWhenFinished / immutableWhenStable).
 */

import type { CachePolicy, DataExpiry } from './types';

export const MS = {
  minute: 60 * 1000,
  hour: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
};

/** Grace after an episode's airingAt before AniList/Kitsu reflect it. */
export const AIRING_GRACE_MS = 30 * MS.minute;
/** Minimum soft lifetime for data-driven expiry (avoid hot loops when airingAt is in the past). */
export const MIN_DATA_SOFT_TTL_MS = 5 * MS.minute;

/**
 * Data-driven expiry helper: fresh until just after the given airing time.
 * `airingAtSec` is a unix timestamp in seconds (AniList convention).
 * `maxSoftMs` caps how far ahead the soft expiry may be.
 */
export function expiryAfterAiring(
  airingAtSec: number | null | undefined,
  nowMs: number,
  maxSoftMs: number,
  graceMs: number = AIRING_GRACE_MS
): DataExpiry | null {
  if (airingAtSec == null || !Number.isFinite(airingAtSec) || airingAtSec <= 0) return null;
  const target = airingAtSec * 1000 + graceMs;
  // Already past (late upstream update / stale payload): fall back to the TTL path rather
  // than refetching every few minutes.
  if (target <= nowMs) return null;
  const soft = Math.min(Math.max(target, nowMs + MIN_DATA_SOFT_TTL_MS), nowMs + maxSoftMs);
  return { softExpiresAt: soft };
}

/**
 * Activity-based soft TTL for forum topic last pages (plan 9.3):
 * clamp(age of newest post / 10, 5 min, 6 h).
 */
export function activityBasedSoftTtlMs(newestPostAtMs: number | null | undefined, nowMs: number): number {
  if (newestPostAtMs == null || !Number.isFinite(newestPostAtMs)) return 30 * MS.minute;
  const age = Math.max(0, nowMs - newestPostAtMs);
  return Math.min(Math.max(age / 10, 5 * MS.minute), 6 * MS.hour);
}

function volatileMediaExpiry(data: unknown, _ctx: unknown, nowMs: number): DataExpiry | null {
  const next = (data as { nextAiringEpisode?: { airingAt?: number } } | null)?.nextAiringEpisode;
  // Airing: refresh just after the next episode airs, never later than the finished soft TTL.
  return expiryAfterAiring(next?.airingAt, nowMs, 7 * MS.day);
}

export const POLICIES: Record<string, CachePolicy> = {
  // ---- AniList media (stable / volatile split) ----
  ANIME_MEDIA_STABLE: {
    namespace: 'ANIME_MEDIA_STABLE',
    maxEntries: 1500,
    storageTier: 'entity',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 90 * MS.day,
    hardTtlMs: 365 * MS.day,
    immutableWhenStable: true,
    revalidationMode: 'none',
    mergeStrategy: 'entity-merge',
    priority: 'high',
  },

  ANIME_MEDIA_VOLATILE: {
    namespace: 'ANIME_MEDIA_VOLATILE',
    maxEntries: 1500,
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 7 * MS.day,
    hardTtlMs: 30 * MS.day,
    softTtlAiringMs: 6 * MS.hour,
    hardTtlAiringMs: 7 * MS.day,
    softTtlFinishedMs: 30 * MS.day,
    hardTtlFinishedMs: 180 * MS.day,
    expiryFrom: volatileMediaExpiry,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'normal',
  },

  /** Legacy full-media namespace (migrated to STABLE/VOLATILE on read). */
  ANILIST_MEDIA: {
    namespace: 'ANILIST_MEDIA',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 24 * MS.hour,
    hardTtlMs: 30 * MS.day,
    softTtlAiringMs: 6 * MS.hour,
    hardTtlAiringMs: 7 * MS.day,
    softTtlFinishedMs: 7 * MS.day,
    hardTtlFinishedMs: 30 * MS.day,
    revalidationMode: 'background',
    allowStaleOnError: true,
    mergeStrategy: 'shallow-merge',
    priority: 'normal',
  },

  ANILIST_CHARACTERS: {
    namespace: 'ANILIST_CHARACTERS',
    maxEntries: 1500,
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 14 * MS.day,
    hardTtlMs: 90 * MS.day,
    softTtlAiringMs: 14 * MS.day,
    hardTtlAiringMs: 90 * MS.day,
    softTtlFinishedMs: 90 * MS.day,
    hardTtlFinishedMs: 365 * MS.day,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'normal',
  },

  ANILIST_RECOMMENDATIONS: {
    namespace: 'ANILIST_RECOMMENDATIONS',
    maxEntries: 1500,
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 14 * MS.day,
    hardTtlMs: 180 * MS.day,
    softTtlAiringMs: 14 * MS.day,
    hardTtlAiringMs: 180 * MS.day,
    softTtlFinishedMs: 30 * MS.day,
    hardTtlFinishedMs: 180 * MS.day,
    changeRateBackoff: true,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'normal',
  },

  // ---- Discover feed (see src/discover) ----
  /** AniList recommendations of ONE seed (key `seed:<malId>`), normalized to DiscoverCard payloads. */
  DISCOVER_SEED_RECS: {
    namespace: 'DISCOVER_SEED_RECS',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 7 * MS.day,
    hardTtlMs: 60 * MS.day,
    // One entry per seed (~12 cards, ~15 KB): a new seed combination reuses the seeds it shares.
    maxEntries: 400,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'low',
  },

  /**
   * One normalized Discover card per series (key `card:<malId>`): genres, tags, cover, synopsis.
   * Filled from every Discover response, read by library taste lookups (only unseen ids fetched).
   */
  DISCOVER_CARD: {
    namespace: 'DISCOVER_CARD',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 30 * MS.day,
    hardTtlMs: 90 * MS.day,
    maxEntries: 3000,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'low',
  },

  /** One page (25) of a taste / explore pool query; random pages make keys unbounded, so capped. */
  DISCOVER_POOL_PAGE: {
    namespace: 'DISCOVER_POOL_PAGE',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 3 * MS.day,
    hardTtlMs: 30 * MS.day,
    maxEntries: 150,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'low',
  },

  ANILIST_REVIEWS: {
    namespace: 'ANILIST_REVIEWS',
    maxEntries: 1500,
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 14 * MS.day,
    hardTtlMs: 180 * MS.day,
    changeRateBackoff: true,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'low',
  },

  ANILIST_REVIEW_BODY: {
    namespace: 'ANILIST_REVIEW_BODY',
    maxEntries: 1500,
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 90 * MS.day,
    hardTtlMs: 365 * MS.day,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'low',
  },

  // ---- AniList feeds / lists ----
  ANILIST_FEED: {
    namespace: 'ANILIST_FEED',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 24 * MS.hour,
    hardTtlMs: 30 * MS.day,
    changeRateBackoff: true,
    revalidationMode: 'background',
    allowStaleOnError: true,
    mergeStrategy: 'replace',
    priority: 'high',
  },

  /** Infinite-scroll lists (popular/top/trending/season/upcoming), keyed by list + page. */
  ANILIST_LIST_PAGE: {
    namespace: 'ANILIST_LIST_PAGE',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 3 * MS.day,
    hardTtlMs: 30 * MS.day,
    changeRateBackoff: true,
    revalidationMode: 'background',
    allowStaleOnError: true,
    mergeStrategy: 'replace',
    priority: 'normal',
  },

  /** Genre browse pages (genre + sort + status + format + page). */
  ANILIST_GENRE_PAGE: {
    namespace: 'ANILIST_GENRE_PAGE',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 3 * MS.day,
    hardTtlMs: 30 * MS.day,
    changeRateBackoff: true,
    revalidationMode: 'background',
    allowStaleOnError: true,
    mergeStrategy: 'replace',
    priority: 'normal',
  },

  /** Airing calendar. Callers should pass expiryFrom = next airingAt (see expiryAfterAiring). */
  ANILIST_CALENDAR: {
    namespace: 'ANILIST_CALENDAR',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 15 * MS.minute,
    hardTtlMs: 24 * MS.hour,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'normal',
  },

  /** Home "discovery recs" per source malId (recommendations of the first continue/watchlist item). */
  ANILIST_DISCOVERY_RECS: {
    namespace: 'ANILIST_DISCOVERY_RECS',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 7 * MS.day,
    hardTtlMs: 60 * MS.day,
    changeRateBackoff: true,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'low',
  },

  /** Search screen trending suggestions. */
  ANILIST_TRENDING_SUGGEST: {
    namespace: 'ANILIST_TRENDING_SUGGEST',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 24 * MS.hour,
    hardTtlMs: 30 * MS.day,
    changeRateBackoff: true,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'low',
  },

  /** Episode-alert sync: airing info for watchlist shows (batched, background). */
  ANILIST_AIRING_ALERTS: {
    namespace: 'ANILIST_AIRING_ALERTS',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 3 * MS.hour,
    hardTtlMs: 24 * MS.hour,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'low',
  },

  /** Search results: memory only, short TTL. */
  ANILIST_SEARCH: {
    namespace: 'ANILIST_SEARCH',
    storageTier: 'memory',
    memoryEnabled: true,
    source: 'anilist',
    softTtlMs: 1 * MS.hour,
    hardTtlMs: 1 * MS.hour,
    revalidationMode: 'blocking',
    allowStaleOnError: false,
    priority: 'low',
  },

  /**
   * Degraded metadata (Jikan / Kitsu) served while AniList is unavailable: memory only and short,
   * so AniList data takes over again as soon as it is reachable. Never written to AniList namespaces.
   */
  METADATA_FALLBACK: {
    namespace: 'METADATA_FALLBACK',
    storageTier: 'memory',
    memoryEnabled: true,
    source: 'jikan',
    softTtlMs: 15 * MS.minute,
    hardTtlMs: 1 * MS.hour,
    revalidationMode: 'blocking',
    allowStaleOnError: false,
    priority: 'low',
  },

  // ---- Forum (MAL / Jikan) ----
  /**
   * Forum topic LAST page (comments). Callers pass expiryFrom from activity (forumCache/ttl.ts:
   * clamp(newest post age / 10, 6 h, 7 d)). Reading material, not a live feed.
   */
  MAL_FORUM_TOPIC: {
    namespace: 'MAL_FORUM_TOPIC',
    maxEntries: 1500,
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'mal',
    softTtlMs: 6 * MS.hour,
    hardTtlMs: 60 * MS.day,
    changeRateBackoff: true,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'normal',
  },

  /** Forum topic non-last pages: a full page at a fixed offset almost never changes. */
  MAL_FORUM_TOPIC_PAGE: {
    namespace: 'MAL_FORUM_TOPIC_PAGE',
    maxEntries: 1500,
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'mal',
    softTtlMs: 30 * MS.day,
    hardTtlMs: 90 * MS.day,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'low',
  },

  /** Forum topic list of one anime (MAL anime-scoped page, 50 topics). Own namespace (was shared with MAL_FORUM_TOPIC). */
  MAL_FORUM_LIST: {
    namespace: 'MAL_FORUM_LIST',
    maxEntries: 1000,
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'mal',
    softTtlMs: 7 * MS.day,
    hardTtlMs: 60 * MS.day,
    changeRateBackoff: true,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'normal',
  },

  JIKAN_FORUM_LIST: {
    namespace: 'JIKAN_FORUM_LIST',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'jikan',
    softTtlMs: 7 * MS.day,
    hardTtlMs: 60 * MS.day,
    changeRateBackoff: true,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'normal',
  },

  /** (malId, episode) -> forum topic id map. */
  EPISODE_TOPIC_MAP: {
    namespace: 'EPISODE_TOPIC_MAP',
    maxEntries: 3000,
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'mal',
    softTtlMs: 7 * MS.day,
    hardTtlMs: 30 * MS.day,
    negativeCacheTtlMs: 1 * MS.hour,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'normal',
  },

  // ---- Kitsu episodes ----
  /** Single Kitsu episode lookup (player next-episode / resume). */
  KITSU_EPISODE_PAGE: {
    namespace: 'KITSU_EPISODE_PAGE',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'kitsu',
    softTtlMs: 7 * MS.day,
    hardTtlMs: 180 * MS.day,
    immutableWhenFinished: true,
    softTtlFinishedMs: 365 * MS.day,
    hardTtlFinishedMs: 365 * MS.day,
    softTtlAiringMs: 30 * MS.day,
    hardTtlAiringMs: 180 * MS.day,
    softTtlFrontierMs: 6 * MS.hour,
    hardTtlFrontierMs: 30 * MS.day,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'high',
  },

  KITSU_EPISODES_PAGE: {
    namespace: 'KITSU_EPISODES_PAGE',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'kitsu',
    softTtlMs: 7 * MS.day,
    hardTtlMs: 180 * MS.day,
    immutableWhenFinished: true,
    softTtlFinishedMs: 365 * MS.day,
    hardTtlFinishedMs: 365 * MS.day,
    softTtlAiringMs: 30 * MS.day,
    hardTtlAiringMs: 180 * MS.day,
    softTtlFrontierMs: 6 * MS.hour,
    hardTtlFrontierMs: 30 * MS.day,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'high',
  },

  // ---- AniSkip ----
  /** Skip segments per (malId, episode). Callers pass expiryFrom: 7 d when found, 1 d when empty. ETag revalidation. */
  ANISKIP_SEGMENTS: {
    namespace: 'ANISKIP_SEGMENTS',
    maxEntries: 2000,
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'aniskip',
    softTtlMs: 7 * MS.day,
    hardTtlMs: 180 * MS.day,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'normal',
  },

  // ---- Filler guide ----
  /** animefillerlist.com episode kinds per AniList id. Callers pass expiryFrom (60 d / 7 d airing / 30 d missing). */
  FILLER_GUIDE: {
    namespace: 'FILLER_GUIDE',
    maxEntries: 500,
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'animefillerlist',
    softTtlMs: 30 * MS.day,
    hardTtlMs: 365 * MS.day,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'normal',
  },

  // ---- Mappings ----
  /** Resolved Kitsu id per MAL/AniList id; misses negative-cached 7 d. */
  KITSU_ID_MAP: {
    namespace: 'KITSU_ID_MAP',
    maxEntries: 3000,
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'kitsu',
    softTtlMs: 90 * MS.day,
    hardTtlMs: 365 * MS.day,
    negativeCacheTtlMs: 7 * MS.day,
    revalidationMode: 'none',
    priority: 'high',
  },

  /** Provider show identity / slug match. Optimistic reuse; re-resolve on failure. */
  PROVIDER_SHOW_MAP: {
    namespace: 'PROVIDER_SHOW_MAP',
    maxEntries: 3000,
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'provider',
    softTtlMs: 30 * MS.day,
    hardTtlMs: 90 * MS.day,
    negativeCacheTtlMs: 24 * MS.hour,
    revalidationMode: 'none',
    priority: 'high',
  },

  ID_MAPPING: {
    namespace: 'ID_MAPPING',
    maxEntries: 3000,
    storageTier: 'entity',
    memoryEnabled: true,
    softTtlMs: 90 * MS.day,
    hardTtlMs: 365 * MS.day,
    negativeCacheTtlMs: 30 * MS.day,
    mergeStrategy: 'entity-merge',
    revalidationMode: 'none',
    priority: 'critical',
  },

  /**
   * Image page URL (e.g. ibb.co share page in a review/comment) -> direct image URL. Effectively
   * immutable; `{ url: null }` records "page has no image" so it is not re-scraped either.
   */
  RESOLVED_IMAGE_URL: {
    namespace: 'RESOLVED_IMAGE_URL',
    maxEntries: 1000,
    storageTier: 'persistent',
    memoryEnabled: true,
    softTtlMs: 365 * MS.day,
    hardTtlMs: 365 * MS.day,
    revalidationMode: 'none',
    allowStaleOnError: true,
    priority: 'low',
  },

  // ---- Streaming ----
  STREAMING_SERIES: {
    namespace: 'STREAMING_SERIES',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'realdebrid',
    softTtlMs: 7 * MS.day,
    hardTtlMs: 30 * MS.day,
    negativeCacheTtlMs: 12 * MS.hour,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'high',
  },

  SLUG_CACHE: {
    namespace: 'SLUG_CACHE',
    storageTier: 'persistent',
    memoryEnabled: true,
    source: 'provider',
    softTtlMs: 365 * MS.day,
    hardTtlMs: 365 * MS.day,
    negativeCacheTtlMs: 7 * MS.day,
    revalidationMode: 'none',
    priority: 'high',
  },

  /** User preference (durable). Excluded from LRU limits. */
  STREAMING_PICK_PREFERENCE: {
    namespace: 'STREAMING_PICK_PREFERENCE',
    storageTier: 'persistent',
    memoryEnabled: true,
    softTtlMs: 365 * 10 * MS.day,
    hardTtlMs: 365 * 10 * MS.day,
    revalidationMode: 'none',
    priority: 'high',
  },
};

/** Namespaces never evicted by LRU limits (only by their own hard TTL). */
export const LRU_EXEMPT_NAMESPACES = new Set<string>(['STREAMING_PICK_PREFERENCE']);
