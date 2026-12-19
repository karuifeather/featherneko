/**
 * In-memory cache metrics store. Aggregates events, exposes snapshots.
 * Lifetime persistence is handled separately (cacheMetricsStore persistence module).
 */

import type {
  CacheMetricsCounters,
  CacheMetricsTiming,
  NamespaceMetrics,
  SourceMetrics,
  CacheMetricEventPayload,
  CacheMetricsBaseline,
} from './types';
import type { CacheMetricEventName } from './events';

const EMPTY_COUNTERS: CacheMetricsCounters = {
  totalReads: 0,
  totalWrites: 0,
  memoryHits: 0,
  persistentHits: 0,
  entityHits: 0,
  cacheMisses: 0,
  networkFetches: 0,
  requestsAvoidedFresh: 0,
  requestsAvoidedNegative: 0,
  requestsAvoidedBySourceHealth: 0,
  requestsDeduped: 0,
  entityPageReconstructions: 0,
  staleHits: 0,
  staleServedOnError: 0,
  staleServedWhileRateLimited: 0,
  backgroundRevalidationsStarted: 0,
  backgroundRevalidationsSucceeded: 0,
  backgroundRevalidationsFailed: 0,
  negativeCacheHits: 0,
  negativeWrites: 0,
  evictionsExpired: 0,
  evictionsBroken: 0,
  evictionsNamespaceLimit: 0,
  evictionsGlobalLimit: 0,
  sourceFailures: 0,
  sourceRateLimited: 0,
  sourceSuccesses: 0,
  deferredRefreshes: 0,
  legacyCacheMigrations: 0,
  legacyFallbackReads: 0,
  networkRequestsMade: 0,
  conditionalRequestsSent: 0,
  conditionalNotModified: 0,
  notModifiedBytesKnown: 0,
  notModifiedBytesUnknown: 0,
  circuitOpened: 0,
  circuitShortCircuited: 0,
  budgetDeferred: 0,
  sourceTimeouts: 0,
  backgroundSkippedRateLimited: 0,
  backgroundSkippedCircuitOpen: 0,
  backgroundSkippedUnhealthy: 0,
  backgroundSkippedInflight: 0,
  ttlBackoffExtended: 0,
  ttlBackoffReset: 0,
  contentUnchangedWritesSkipped: 0,
  notifyFired: 0,
  indexFlushes: 0,
  evictionsOrphaned: 0,
  refetchThrottled: 0,
  payloadsRejected: 0,
};

/** Events that map 1:1 to a counter (delta honoured). Session, lifetime and per-source where noted. */
const SIMPLE_COUNTER_EVENTS: Partial<Record<CacheMetricEventName, keyof CacheMetricsCounters>> = {
  conditional_request_sent: 'conditionalRequestsSent',
  circuit_opened: 'circuitOpened',
  circuit_short_circuited: 'circuitShortCircuited',
  budget_deferred: 'budgetDeferred',
  source_timeout: 'sourceTimeouts',
  background_revalidate_skipped_rate_limited: 'backgroundSkippedRateLimited',
  background_revalidate_skipped_circuit_open: 'backgroundSkippedCircuitOpen',
  background_revalidate_skipped_unhealthy: 'backgroundSkippedUnhealthy',
  background_revalidate_skipped_inflight: 'backgroundSkippedInflight',
  ttl_backoff_extended: 'ttlBackoffExtended',
  ttl_backoff_reset: 'ttlBackoffReset',
  content_unchanged_write_skipped: 'contentUnchangedWritesSkipped',
  notify_fired: 'notifyFired',
  index_flush: 'indexFlushes',
  eviction_orphaned: 'evictionsOrphaned',
  refetch_throttled: 'refetchThrottled',
  payload_rejected: 'payloadsRejected',
};

/** Subset of the simple events that are also tracked per source. */
const SOURCE_COUNTER_EVENTS: Partial<Record<CacheMetricEventName, keyof SourceMetrics>> = {
  conditional_request_sent: 'conditionalSent',
  source_timeout: 'timeouts',
  circuit_opened: 'circuitOpened',
  circuit_short_circuited: 'circuitShortCircuited',
  budget_deferred: 'budgetDeferred',
};

/** Bounds for persisted baseline structures. */
export const MAX_HOSTS = 40;
export const REQUEST_DAYS_KEPT = 7;

function dayKey(t = Date.now()): string {
  const d = new Date(t);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

const EMPTY_TIMING: CacheMetricsTiming = {
  totalMemoryReadMs: 0,
  totalPersistentReadMs: 0,
  totalEntityReadMs: 0,
  totalNetworkFetchMs: 0,
};

function emptyNamespace(): NamespaceMetrics {
  return {
    reads: 0,
    writes: 0,
    hits: 0,
    misses: 0,
    staleHits: 0,
    negativeHits: 0,
    deduped: 0,
    avoidedRequests: 0,
    revalidations: 0,
    networkFetches: 0,
    entityFallbacks: 0,
  };
}

function emptySource(): SourceMetrics {
  return {
    successes: 0,
    failures: 0,
    rateLimited: 0,
    staleFallbacks: 0,
    deferredRefreshes: 0,
    networkFetches: 0,
    requests: 0,
    conditionalSent: 0,
    notModified: 0,
    notModifiedBytesKnown: 0,
    notModifiedBytesUnknown: 0,
    timeouts: 0,
    circuitOpened: 0,
    circuitShortCircuited: 0,
    budgetDeferred: 0,
  };
}

const session: CacheMetricsCounters = { ...EMPTY_COUNTERS };
const lifetime: CacheMetricsCounters = { ...EMPTY_COUNTERS };
const sessionTiming: CacheMetricsTiming = { ...EMPTY_TIMING };
const lifetimeTiming: CacheMetricsTiming = { ...EMPTY_TIMING };
const namespaces: Record<string, NamespaceMetrics> = {};
const sources: Record<string, SourceMetrics> = {};
/** Lifetime-style (not cleared by session reset): per-day requests per source, per-host requests, baseline. */
const requestDays: Record<string, Record<string, number>> = {};
const hosts: Record<string, number> = {};
let baseline: CacheMetricsBaseline | null = null;

function bumpRequestDay(src: string): void {
  const days = (requestDays[src] ??= {});
  const k = dayKey();
  days[k] = (days[k] ?? 0) + 1;
  const keys = Object.keys(days).sort();
  while (keys.length > REQUEST_DAYS_KEPT) delete days[keys.shift() as string];
}

function bumpHost(host: string): void {
  const h = host.toLowerCase().slice(0, 100);
  if (hosts[h] != null) hosts[h]++;
  else if (Object.keys(hosts).length < MAX_HOSTS) hosts[h] = 1;
  else hosts.other = (hosts.other ?? 0) + 1;
}

function ensureNamespace(ns: string): NamespaceMetrics {
  if (!namespaces[ns]) namespaces[ns] = { ...emptyNamespace() };
  return namespaces[ns];
}

function ensureSource(src: string): SourceMetrics {
  if (!sources[src]) sources[src] = { ...emptySource() };
  return sources[src];
}

function increment(
  target: CacheMetricsCounters,
  key: keyof CacheMetricsCounters,
  delta = 1
): void {
  (target[key] as number) += Math.max(0, delta);
}

export function recordCacheMetric(
  eventName: CacheMetricEventName,
  payload?: CacheMetricEventPayload
): void {
  const ns = payload?.namespace;
  const src = payload?.source;
  const dur = payload?.durationMs ?? 0;

  const isReadEvent =
    eventName === 'memory_hit' ||
    eventName === 'persistent_hit' ||
    eventName === 'entity_hit' ||
    eventName === 'cache_miss' ||
    eventName === 'stale_hit' ||
    eventName === 'negative_hit';

  if (isReadEvent) {
    increment(session, 'totalReads');
    increment(lifetime, 'totalReads');
  }

  switch (eventName) {
    case 'memory_hit':
      increment(session, 'memoryHits');
      increment(lifetime, 'memoryHits');
      sessionTiming.totalMemoryReadMs += dur;
      lifetimeTiming.totalMemoryReadMs += dur;
      if (ns) {
        const n = ensureNamespace(ns);
        n.reads++;
        n.hits++;
      }
      break;

    case 'persistent_hit':
      increment(session, 'persistentHits');
      increment(lifetime, 'persistentHits');
      sessionTiming.totalPersistentReadMs += dur;
      lifetimeTiming.totalPersistentReadMs += dur;
      if (ns) {
        const n = ensureNamespace(ns);
        n.reads++;
        n.hits++;
      }
      break;

    case 'entity_hit':
      increment(session, 'entityHits');
      increment(lifetime, 'entityHits');
      sessionTiming.totalEntityReadMs += dur;
      lifetimeTiming.totalEntityReadMs += dur;
      if (ns) {
        const n = ensureNamespace(ns);
        n.reads++;
        n.hits++;
      }
      break;

    case 'cache_miss':
      increment(session, 'cacheMisses');
      increment(lifetime, 'cacheMisses');
      if (ns) {
        ensureNamespace(ns).misses++;
      }
      break;

    case 'stale_hit':
      increment(session, 'staleHits');
      increment(lifetime, 'staleHits');
      if (ns) ensureNamespace(ns).staleHits++;
      break;

    case 'negative_hit':
      increment(session, 'negativeCacheHits');
      increment(lifetime, 'negativeCacheHits');
      if (ns) ensureNamespace(ns).negativeHits++;
      break;

    case 'cache_write':
      increment(session, 'totalWrites');
      increment(lifetime, 'totalWrites');
      if (ns) ensureNamespace(ns).writes++;
      break;

    case 'negative_write':
      increment(session, 'negativeWrites');
      increment(lifetime, 'negativeWrites');
      if (ns) ensureNamespace(ns).writes++;
      break;

    case 'revalidation_started':
      increment(session, 'backgroundRevalidationsStarted');
      increment(lifetime, 'backgroundRevalidationsStarted');
      if (ns) ensureNamespace(ns).revalidations++;
      break;

    case 'revalidation_success':
      increment(session, 'backgroundRevalidationsSucceeded');
      increment(lifetime, 'backgroundRevalidationsSucceeded');
      break;

    case 'revalidation_failure':
      increment(session, 'backgroundRevalidationsFailed');
      increment(lifetime, 'backgroundRevalidationsFailed');
      break;

    case 'network_fetch_started':
      increment(session, 'networkFetches');
      increment(lifetime, 'networkFetches');
      if (ns) ensureNamespace(ns).networkFetches++;
      if (src) ensureSource(src).networkFetches++;
      break;

    case 'network_fetch_success':
      if (dur > 0) {
        sessionTiming.totalNetworkFetchMs += dur;
        lifetimeTiming.totalNetworkFetchMs += dur;
      }
      break;

    case 'network_fetch_failure':
      break; // already counted as fetch_started

    case 'request_deduped':
      increment(session, 'requestsDeduped');
      increment(lifetime, 'requestsDeduped');
      if (ns) ensureNamespace(ns).deduped++;
      break;

    case 'request_avoided_fresh':
      increment(session, 'requestsAvoidedFresh');
      increment(lifetime, 'requestsAvoidedFresh');
      if (ns) ensureNamespace(ns).avoidedRequests++;
      break;

    case 'request_avoided_negative':
      increment(session, 'requestsAvoidedNegative');
      increment(lifetime, 'requestsAvoidedNegative');
      if (ns) ensureNamespace(ns).avoidedRequests++;
      break;

    case 'request_avoided_source_health':
      increment(session, 'requestsAvoidedBySourceHealth');
      increment(lifetime, 'requestsAvoidedBySourceHealth');
      if (src) ensureSource(src).staleFallbacks++;
      break;

    case 'stale_served_on_error':
      increment(session, 'staleServedOnError');
      increment(lifetime, 'staleServedOnError');
      if (src) ensureSource(src).staleFallbacks++;
      break;

    case 'stale_served_while_rate_limited':
      increment(session, 'staleServedWhileRateLimited');
      increment(lifetime, 'staleServedWhileRateLimited');
      if (src) ensureSource(src).staleFallbacks++;
      break;

    case 'refresh_deferred_source_health':
      increment(session, 'deferredRefreshes');
      increment(lifetime, 'deferredRefreshes');
      if (src) ensureSource(src).deferredRefreshes++;
      break;

    case 'episode_page_reconstructed_from_entities':
      increment(session, 'entityPageReconstructions');
      increment(lifetime, 'entityPageReconstructions');
      if (ns) ensureNamespace(ns).entityFallbacks++;
      break;

    case 'eviction_expired': {
      const de = payload?.delta ?? 1;
      increment(session, 'evictionsExpired', de);
      increment(lifetime, 'evictionsExpired', de);
      break;
    }

    case 'eviction_broken': {
      const db = payload?.delta ?? 1;
      increment(session, 'evictionsBroken', db);
      increment(lifetime, 'evictionsBroken', db);
      break;
    }

    case 'eviction_namespace_limit': {
      const dn = payload?.delta ?? 1;
      increment(session, 'evictionsNamespaceLimit', dn);
      increment(lifetime, 'evictionsNamespaceLimit', dn);
      break;
    }

    case 'eviction_global_limit': {
      const dg = payload?.delta ?? 1;
      increment(session, 'evictionsGlobalLimit', dg);
      increment(lifetime, 'evictionsGlobalLimit', dg);
      break;
    }

    case 'source_success':
      increment(session, 'sourceSuccesses');
      increment(lifetime, 'sourceSuccesses');
      if (src) ensureSource(src).successes++;
      break;

    case 'source_failure':
      increment(session, 'sourceFailures');
      increment(lifetime, 'sourceFailures');
      if (src) ensureSource(src).failures++;
      break;

    case 'source_rate_limited':
      increment(session, 'sourceRateLimited');
      increment(lifetime, 'sourceRateLimited');
      if (src) ensureSource(src).rateLimited++;
      break;

    case 'legacy_cache_migrated': {
      const dm = payload?.delta ?? 1;
      increment(session, 'legacyCacheMigrations', dm);
      increment(lifetime, 'legacyCacheMigrations', dm);
      break;
    }

    case 'legacy_cache_fallback_used':
      increment(session, 'legacyFallbackReads');
      increment(lifetime, 'legacyFallbackReads');
      break;

    case 'network_request_sent':
      increment(session, 'networkRequestsMade');
      increment(lifetime, 'networkRequestsMade');
      if (src) {
        ensureSource(src).requests++;
        bumpRequestDay(src);
      }
      if (payload?.host) bumpHost(payload.host);
      break;

    case 'conditional_not_modified': {
      increment(session, 'conditionalNotModified');
      increment(lifetime, 'conditionalNotModified');
      const known = typeof payload?.bytes === 'number' && payload.bytes > 0;
      const key = known ? 'notModifiedBytesKnown' : 'notModifiedBytesUnknown';
      const amount = known ? (payload?.bytes as number) : 1;
      increment(session, key, amount);
      increment(lifetime, key, amount);
      if (src) {
        const sm = ensureSource(src);
        sm.notModified++;
        if (known) sm.notModifiedBytesKnown += amount;
        else sm.notModifiedBytesUnknown++;
      }
      break;
    }

    // Mirror of conditional_not_modified on the cache side: intentionally not counted (no double count).
    case 'not_modified_ttl_refreshed':
      break;

    default: {
      const counter = SIMPLE_COUNTER_EVENTS[eventName];
      if (counter) {
        const d = payload?.delta ?? 1;
        increment(session, counter, d);
        increment(lifetime, counter, d);
        const sc = SOURCE_COUNTER_EVENTS[eventName];
        if (sc && src) (ensureSource(src)[sc] as number) += Math.max(0, d);
      }
      break;
    }
  }
}

export function getCacheMetricsSnapshot(): {
  session: CacheMetricsCounters;
  lifetime: CacheMetricsCounters;
  sessionTiming: CacheMetricsTiming;
  lifetimeTiming: CacheMetricsTiming;
  namespaces: Record<string, NamespaceMetrics>;
  sources: Record<string, SourceMetrics>;
  baseline: CacheMetricsBaseline | null;
  requestDays: Record<string, Record<string, number>>;
  hosts: Record<string, number>;
  lastUpdated: number;
} {
  return {
    session: { ...session },
    lifetime: { ...lifetime },
    sessionTiming: { ...sessionTiming },
    lifetimeTiming: { ...lifetimeTiming },
    namespaces: JSON.parse(JSON.stringify(namespaces)),
    sources: JSON.parse(JSON.stringify(sources)),
    baseline: baseline ? JSON.parse(JSON.stringify(baseline)) : null,
    requestDays: JSON.parse(JSON.stringify(requestDays)),
    hosts: { ...hosts },
    lastUpdated: Date.now(),
  };
}

export function resetSessionMetrics(): void {
  Object.assign(session, EMPTY_COUNTERS);
  Object.assign(sessionTiming, EMPTY_TIMING);
  for (const k of Object.keys(namespaces)) {
    Object.assign(namespaces[k], emptyNamespace());
  }
  for (const k of Object.keys(sources)) {
    Object.assign(sources[k], emptySource());
  }
}

export function resetLifetimeMetrics(): void {
  Object.assign(lifetime, EMPTY_COUNTERS);
  Object.assign(lifetimeTiming, EMPTY_TIMING);
  for (const k of Object.keys(requestDays)) delete requestDays[k];
  for (const k of Object.keys(hosts)) delete hosts[k];
  baseline = null;
}

/**
 * Start a new Phase 0 measurement window: remembers current lifetime counters and per-source
 * stats so a fixed user flow can be measured as "since baseline". Persisted via the normal flush.
 */
export function resetBaseline(): void {
  baseline = {
    startedAt: Date.now(),
    counters: { ...lifetime },
    sources: JSON.parse(JSON.stringify(sources)),
  };
}

export function clearBaseline(): void {
  baseline = null;
}

export function getLifetimeForPersistence(): {
  lifetime: CacheMetricsCounters;
  lifetimeTiming: CacheMetricsTiming;
  namespaces: Record<string, NamespaceMetrics>;
  sources: Record<string, SourceMetrics>;
  baseline: CacheMetricsBaseline | null;
  requestDays: Record<string, Record<string, number>>;
  hosts: Record<string, number>;
} {
  return {
    lifetime: { ...lifetime },
    lifetimeTiming: { ...lifetimeTiming },
    namespaces: JSON.parse(JSON.stringify(namespaces)),
    sources: JSON.parse(JSON.stringify(sources)),
    baseline: baseline ? JSON.parse(JSON.stringify(baseline)) : null,
    requestDays: JSON.parse(JSON.stringify(requestDays)),
    hosts: { ...hosts },
  };
}

export function hydrateLifetimeFromPersistence(data: {
  lifetime: CacheMetricsCounters;
  lifetimeTiming: CacheMetricsTiming;
  namespaces: Record<string, NamespaceMetrics>;
  sources: Record<string, SourceMetrics>;
  baseline?: CacheMetricsBaseline | null;
  requestDays?: Record<string, Record<string, number>>;
  hosts?: Record<string, number>;
}): void {
  Object.assign(lifetime, EMPTY_COUNTERS, data.lifetime);
  Object.assign(lifetimeTiming, data.lifetimeTiming);
  Object.assign(namespaces, data.namespaces);
  for (const [k, v] of Object.entries(data.sources)) sources[k] = { ...emptySource(), ...v };
  if (data.requestDays) Object.assign(requestDays, data.requestDays);
  if (data.hosts) Object.assign(hosts, data.hosts);
  baseline = data.baseline
    ? {
        ...data.baseline,
        counters: { ...EMPTY_COUNTERS, ...data.baseline.counters },
        sources: Object.fromEntries(
          Object.entries(data.baseline.sources ?? {}).map(([k, v]) => [k, { ...emptySource(), ...v }])
        ),
      }
    : null;
}
