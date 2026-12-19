/**
 * Core cache types for the policy-driven caching system.
 * See docs/cache.md for full architecture.
 */

export type CacheStatus =
  | 'fresh'
  | 'stale'
  | 'expired'
  | 'immutable'
  | 'negative'
  | 'broken';

export type StorageTier = 'memory' | 'persistent' | 'entity';

export type RevalidationMode = 'none' | 'on-read' | 'background' | 'blocking';

export type CacheSource =
  | 'anilist'
  | 'kitsu'
  | 'realdebrid'
  | 'nyaa'
  | 'provider'
  | 'derived'
  | 'local'
  | 'mal'
  | 'jikan'
  | 'aniskip'
  | 'animefillerlist';

export type MergeStrategy = 'replace' | 'shallow-merge' | 'entity-merge';

export type CachePriority = 'low' | 'normal' | 'high' | 'critical';

/** `open` = circuit breaker open (source considered down; see plan section 8). */
export type SourceHealth = 'healthy' | 'degraded' | 'rate_limited' | 'open';

/** HTTP validators stored with an entry for conditional revalidation. */
export interface Validator {
  etag?: string;
  lastModified?: string;
}

/** Absolute expiry times derived from data (ms since epoch). */
export interface DataExpiry {
  softExpiresAt?: number;
  hardExpiresAt?: number;
  immutable?: boolean;
}

/** Derive expiry from the payload itself (e.g. nextAiringEpisode.airingAt + grace). Return null to fall back to TTLs. */
export type ExpiryFrom<T = unknown> = (
  data: T,
  context: CacheContext | null | undefined,
  nowMs: number
) => DataExpiry | null | undefined;

export interface CachePolicy {
  namespace: string;
  storageTier: StorageTier;
  memoryEnabled: boolean;
  negativeCacheTtlMs?: number;
  softTtlMs?: number;
  hardTtlMs?: number;
  /** Always immutable regardless of context. Prefer immutableWhenFinished / immutableWhenStable. */
  immutable?: boolean;
  revalidationMode: RevalidationMode;
  /**
   * Entry is written immutable when the context says the series is finished
   * (isCompletedSeries / FINISHED / CANCELLED) and the page is not a frontier page.
   * Immutable is never copied from the policy unconditionally.
   */
  immutableWhenFinished?: boolean;
  /** Entry is written immutable when context.isStableSegment is true. */
  immutableWhenStable?: boolean;
  /** Policy-level data-driven expiry. A per-call expiryFrom takes precedence. */
  expiryFrom?: ExpiryFrom<any>;
  /** Double soft TTL (up to maxTtlMultiplier) when a revalidation returns identical content. */
  changeRateBackoff?: boolean;
  /** Cap for change-rate backoff. Default 8. */
  maxTtlMultiplier?: number;
  maxEntries?: number;
  source?: CacheSource;
  allowStaleOnError?: boolean;
  mergeStrategy?: MergeStrategy;
  priority?: CachePriority;
  /** Context-dependent: use soft/hard for airing vs finished anime */
  softTtlAiringMs?: number;
  hardTtlAiringMs?: number;
  softTtlFinishedMs?: number;
  hardTtlFinishedMs?: number;
  softTtlFrontierMs?: number;
  hardTtlFrontierMs?: number;
}

export interface CacheEntryMeta {
  namespace: string;
  key: string;
  version: number;
  createdAt: number;
  updatedAt: number;
  fetchedAt: number;
  lastAccessedAt: number;
  accessCount: number;
  softExpiresAt?: number;
  hardExpiresAt?: number;
  immutable?: boolean;
  negative?: boolean;
  source?: CacheSource;
  sizeBytesApprox?: number;
  tags?: string[];
  context?: Record<string, unknown>;
  /** HTTP validator from the response that produced `data`. */
  validator?: Validator;
  /** Cheap hash of the serialized payload (change detection / notify gating). */
  contentHash?: string;
  /** Consecutive revalidations that found the content unchanged (hash equal or 304). */
  unchangedCount?: number;
  /** Change-rate backoff multiplier applied to the soft TTL (1..maxTtlMultiplier). */
  ttlMultiplier?: number;
}

export interface CacheEntry<T = unknown> {
  meta: CacheEntryMeta;
  data: T | null;
}

export interface CacheReadResult<T = unknown> {
  hit: boolean;
  status: CacheStatus;
  data: T | null;
  meta?: CacheEntryMeta;
  shouldRevalidate: boolean;
}

export interface CacheContext {
  animeStatus?:
    | 'FINISHED'
    | 'RELEASING'
    | 'NOT_YET_RELEASED'
    | 'CANCELLED'
    | 'HIATUS'
    | string;
  totalEpisodes?: number | null;
  currentEpisode?: number | null;
  isCompletedSeries?: boolean;
  isAiringSeries?: boolean;
  isFrontierPage?: boolean;
  /** Data belongs to a stable segment (e.g. AniList stable media fields). */
  isStableSegment?: boolean;
  /** Explicit immutability decision by the caller; overrides policy derivation. */
  immutable?: boolean;
  sourceHealth?: SourceHealth;
}

export interface ResolvedCachePolicy extends CachePolicy {
  effectiveSoftTtlMs: number;
  effectiveHardTtlMs: number;
  effectiveNegativeTtlMs: number;
  /** Immutability derived from context at resolution time. */
  effectiveImmutable: boolean;
}

/** Options for cacheService.set beyond the classic `overrides`. */
export interface CacheSetOptions<T = unknown> {
  /** Per-call data-driven expiry; wins over policy.expiryFrom. */
  expiryFrom?: ExpiryFrom<T>;
  /** Apply +-10% jitter to TTL-derived expiry. Default true. */
  jitter?: boolean;
  /** Soft TTL multiplier (change-rate backoff). Default 1. */
  ttlMultiplier?: number;
  /** Skip subscriber notification. */
  silent?: boolean;
}
