/**
 * Types for the cache observability / metrics subsystem.
 */

import type { CacheSource } from '../types';

/** Per-namespace aggregations */
export interface NamespaceMetrics {
  reads: number;
  writes: number;
  hits: number;
  misses: number;
  staleHits: number;
  negativeHits: number;
  deduped: number;
  avoidedRequests: number;
  revalidations: number;
  networkFetches: number;
  entityFallbacks: number;
}

/** Per-source aggregations */
export interface SourceMetrics {
  successes: number;
  failures: number;
  rateLimited: number;
  staleFallbacks: number;
  deferredRefreshes: number;
  networkFetches: number;
  /** Real requests dispatched by the central wrapper (Phase 0 baseline). */
  requests: number;
  conditionalSent: number;
  notModified: number;
  /** Bytes saved by 304s where the stored entry size was supplied. */
  notModifiedBytesKnown: number;
  /** 304s whose body size was not supplied (estimated in the view model). */
  notModifiedBytesUnknown: number;
  timeouts: number;
  circuitOpened: number;
  circuitShortCircuited: number;
  budgetDeferred: number;
}

/** Aggregate counters (session or lifetime) */
export interface CacheMetricsCounters {
  totalReads: number;
  totalWrites: number;
  memoryHits: number;
  persistentHits: number;
  entityHits: number;
  cacheMisses: number;
  networkFetches: number;
  requestsAvoidedFresh: number;
  requestsAvoidedNegative: number;
  requestsAvoidedBySourceHealth: number;
  requestsDeduped: number;
  entityPageReconstructions: number;
  staleHits: number;
  staleServedOnError: number;
  staleServedWhileRateLimited: number;
  backgroundRevalidationsStarted: number;
  backgroundRevalidationsSucceeded: number;
  backgroundRevalidationsFailed: number;
  negativeCacheHits: number;
  negativeWrites: number;
  evictionsExpired: number;
  evictionsBroken: number;
  evictionsNamespaceLimit: number;
  evictionsGlobalLimit: number;
  sourceFailures: number;
  sourceRateLimited: number;
  sourceSuccesses: number;
  deferredRefreshes: number;
  legacyCacheMigrations: number;
  legacyFallbackReads: number;
  /** Real requests dispatched by the central wrapper (all sources). */
  networkRequestsMade: number;
  conditionalRequestsSent: number;
  /** 304 responses. Mirror event not_modified_ttl_refreshed is NOT counted separately. */
  conditionalNotModified: number;
  notModifiedBytesKnown: number;
  notModifiedBytesUnknown: number;
  circuitOpened: number;
  /** Wrapper fast-fails; overlaps requestsAvoidedBySourceHealth so never summed into avoided. */
  circuitShortCircuited: number;
  budgetDeferred: number;
  sourceTimeouts: number;
  backgroundSkippedRateLimited: number;
  backgroundSkippedCircuitOpen: number;
  backgroundSkippedUnhealthy: number;
  backgroundSkippedInflight: number;
  ttlBackoffExtended: number;
  ttlBackoffReset: number;
  contentUnchangedWritesSkipped: number;
  notifyFired: number;
  indexFlushes: number;
  evictionsOrphaned: number;
  refetchThrottled: number;
  payloadsRejected: number;
}

/** Baseline marker: lifetime counters/sources captured when the baseline was (re)started. */
export interface CacheMetricsBaseline {
  startedAt: number;
  counters: CacheMetricsCounters;
  sources: Record<string, SourceMetrics>;
}

/** Timing totals (rolling) */
export interface CacheMetricsTiming {
  totalMemoryReadMs: number;
  totalPersistentReadMs: number;
  totalEntityReadMs: number;
  totalNetworkFetchMs: number;
}

/** Full metrics snapshot */
export interface CacheMetricsSnapshot {
  session: CacheMetricsCounters;
  lifetime: CacheMetricsCounters;
  sessionTiming: CacheMetricsTiming;
  lifetimeTiming: CacheMetricsTiming;
  namespaces: Record<string, NamespaceMetrics>;
  sources: Record<string, SourceMetrics>;
  /** Null until resetBaseline() is first called. */
  baseline: CacheMetricsBaseline | null;
  /** Real requests per source per local day (YYYY-MM-DD), last 7 days. */
  requestDays: Record<string, Record<string, number>>;
  /** Real requests per host (bounded; overflow goes to 'other'). */
  hosts: Record<string, number>;
  lastUpdated: number;
}

/** Event payloads for recording */
export interface CacheMetricEventPayload {
  namespace?: string;
  source?: CacheSource;
  durationMs?: number;
  key?: string;
  /** Episode-page validation classification (diagnostic only) */
  classification?: string;
  /** Hostname of the request, when known (per-host counting). */
  host?: string;
  /** Body size in bytes (304s: size of the stored entry that did not need re-download). */
  bytes?: number;
  /** Optional delta for count events (default 1) */
  delta?: number;
}

/**
 * Cache-core events added with cachedQuery / write-behind index (see events.ts).
 * Recorded through recordCacheMetric; the store currently ignores them (default branch)
 * until the insights UI wires counters for them.
 */
export type CacheCoreMetricEventName =
  | 'background_revalidate_skipped_rate_limited'
  | 'background_revalidate_skipped_circuit_open'
  | 'background_revalidate_skipped_unhealthy'
  | 'background_revalidate_skipped_inflight'
  | 'ttl_backoff_extended'
  | 'ttl_backoff_reset'
  | 'content_unchanged_write_skipped'
  | 'notify_fired'
  | 'index_flush'
  | 'eviction_orphaned'
  | 'index_load_failed'
  | 'index_orphans_adopted'
  | 'refetch_throttled'
  | 'payload_rejected'
  | 'not_modified_ttl_refreshed';
