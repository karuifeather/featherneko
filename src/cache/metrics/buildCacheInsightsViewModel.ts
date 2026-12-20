/**
 * Build a view model for the Cache Insights UI from metrics snapshot.
 * Computes derived metrics (hit rate, requests avoided, etc.) without double-counting.
 *
 * @see metricSemantics.ts for definitions of readsServedWithoutNetwork,
 *      networkRequestsAvoided, and estimatedSavedMs.
 */

import type {
  CacheMetricsSnapshot,
  CacheMetricsCounters,
  NamespaceMetrics,
  SourceMetrics,
} from './types';
import {
  CONSERVATIVE_MS_PER_AVOIDED,
  MAX_MS_PER_AVOIDED,
  ESTIMATED_BYTES_PER_304,
} from './metricSemantics';
import type { LiveSourceState, LiveNamespaceState } from './liveState';

export interface CacheInsightsViewModel {
  /** Combined session + lifetime for display */
  totalReads: number;
  totalWrites: number;
  cacheHitRate: number;
  readsServedWithoutNetwork: number;
  requestsAvoidedTotal: number;
  estimatedSavedMs: number;

  /** By tier */
  memoryHits: number;
  persistentHits: number;
  entityHits: number;
  cacheMisses: number;
  networkFetches: number;

  /** Resilience */
  requestsAvoidedFresh: number;
  staleServedOnError: number;
  staleServedWhileRateLimited: number;
  duplicateRequestsCollapsed: number;
  entityReconstructions: number;
  negativeCacheHits: number;
  /** Stale fallbacks + served while rate-limited + deferred refreshes */
  recoveredDuringSourceIssues: number;

  /** Time window: 'session' | 'lifetime' | 'baseline' (since resetBaseline) */
  timeWindow: TimeWindowChoice;
  /** Epoch ms the baseline window started (baseline window only). */
  baselineStartedAt: number | null;

  /** Phase 0: real requests vs requests avoided */
  requestsMade: number;
  requestsMadeBySource: Array<{ source: string; label: string; requests: number; today: number }>;
  requestsByHost: Array<{ host: string; requests: number }>;
  /** Breakdown of requestsAvoidedTotal (fully skipped requests only; sums to the total). */
  avoidedBreakdown: {
    fresh: number;
    negative: number;
    sourceHealth: number;
    deduped: number;
    reconstructed: number;
    budgetDeferred: number;
    backgroundSkipped: number;
    refetchThrottled: number;
  };
  /** 304 responses: a request WAS made but the body was not downloaded. Not part of requestsAvoidedTotal. */
  conditional: {
    sent: number;
    notModified: number;
    ratio: number;
    bytesSaved: number;
    bytesSavedIsEstimate: boolean;
  };
  /** Wrapper fast-fails (overlap with sourceHealth avoided, so shown separately, never summed). */
  circuitShortCircuited: number;
  circuitOpened: number;
  sourceTimeouts: number;
  /** Future-request reducers (not requests avoided today). */
  backoff: { extended: number; reset: number; unchangedWritesSkipped: number; notifyFired: number };
  /** Share of (avoided + made) that never hit the network. */
  avoidedShare: number;

  /** Cache index */
  indexFlushes: number;
  evictions: {
    expired: number;
    broken: number;
    namespaceLimit: number;
    globalLimit: number;
    orphaned: number;
    total: number;
  };
  payloadsRejected: number;

  /** Live source state (health, budget); empty when no live state supplied */
  sources: Array<LiveSourceRow>;
  /** Per-namespace hit/stale/miss rates + live entry counts */
  namespaceStats: Array<NamespaceRow>;
  totalEntries: number;

  /** Revalidation */
  backgroundRevalidationsStarted: number;
  backgroundRevalidationsSucceeded: number;
  backgroundRevalidationsFailed: number;

  /** Evictions */
  evictionsTotal: number;

  /** Top namespaces */
  topNamespaces: Array<{
    namespace: string;
    label: string;
    reads: number;
    hits: number;
    avoidedRequests: number;
    usefulnessScore: number;
  }>;

  /** Source resilience */
  sourceMetrics: Array<{
    source: string;
    label: string;
    successes: number;
    failures: number;
    rateLimited: number;
    staleFallbacks: number;
    deferredRefreshes: number;
  }>;

  /** Freshness */
  hasData: boolean;
}

export type TimeWindowChoice = 'session' | 'lifetime' | 'baseline';

function emptyExtras() {
  return {
    baselineStartedAt: null,
    requestsMade: 0,
    requestsMadeBySource: [],
    requestsByHost: [],
    avoidedBreakdown: {
      fresh: 0, negative: 0, sourceHealth: 0, deduped: 0, reconstructed: 0,
      budgetDeferred: 0, backgroundSkipped: 0, refetchThrottled: 0,
    },
    conditional: { sent: 0, notModified: 0, ratio: 0, bytesSaved: 0, bytesSavedIsEstimate: false },
    circuitShortCircuited: 0,
    circuitOpened: 0,
    sourceTimeouts: 0,
    backoff: { extended: 0, reset: 0, unchangedWritesSkipped: 0, notifyFired: 0 },
    avoidedShare: 0,
    indexFlushes: 0,
    evictions: { expired: 0, broken: 0, namespaceLimit: 0, globalLimit: 0, orphaned: 0, total: 0 },
    payloadsRejected: 0,
    totalEntries: 0,
  };
}

export interface LiveSourceRow {
  source: string;
  label: string;
  health: 'healthy' | 'degraded' | 'rate_limited' | 'open';
  healthLabel: string;
  /** ms until the circuit/rate-limit window ends (0 when none) */
  retryInMs: number;
  backoffMs: number;
  budgetRemaining: number;
  budgetLimit: number;
  requests: number;
  requestsToday: number;
  timeouts: number;
  conditionalSent: number;
  notModified: number;
  /** notModified / conditionalSent, 0 when none sent */
  notModifiedRatio: number;
  failures: number;
  rateLimited: number;
  circuitOpened: number;
}

export interface NamespaceRow {
  namespace: string;
  label: string;
  reads: number;
  hitRate: number;
  staleRate: number;
  missRate: number;
  entries: number;
  negativeEntries: number;
}

export interface InsightsExtras {
  liveSources?: LiveSourceState[];
  liveNamespaces?: LiveNamespaceState[];
  now?: number;
}

const NAMESPACE_LABELS: Record<string, string> = {
  HOME_FEED: 'Home feed',
  ANILIST_FEED: 'AniList feed',
  ANIME_MEDIA_STABLE: 'Anime details (stable)',
  ANIME_MEDIA_VOLATILE: 'Anime details (volatile)',
  ANILIST_MEDIA: 'AniList media',
  ANILIST_CHARACTERS: 'Characters',
  ANILIST_REVIEWS: 'Reviews',
  ANILIST_RECOMMENDATIONS: 'Recommendations',
  MAL_FORUM_TOPIC: 'MAL forum topic',
  JIKAN_FORUM_LIST: 'Forum list',
  KITSU_EPISODES_PAGE: 'Episode list',
  KITSU_EPISODE_PAGE: 'Episode page',
  STREAMING_SERIES: 'Streaming links',
  STREAM_PLAYBACK: 'Stream playback',
  SLUG_CACHE: 'Slug cache',
  SLUG_RESOLUTION: 'Slug resolution',
  ID_MAPPING: 'ID mapping',
  STREAMING_PICK_PREFERENCE: 'Pick preference',
};

const SOURCE_LABELS: Record<string, string> = {
  anilist: 'AniList',
  kitsu: 'Kitsu',
  realdebrid: 'Real-Debrid',
  nyaa: 'Nyaa',
  provider: 'Provider',
  jikan: 'Jikan',
  mal: 'MyAnimeList',
  aniskip: 'AniSkip',
  animefillerlist: 'Filler list',
  anizip: 'ani.zip',
  derived: 'Derived',
  local: 'Local',
};

function diffCounters(a: CacheMetricsCounters, b: CacheMetricsCounters): CacheMetricsCounters {
  const out = { ...a };
  for (const k of Object.keys(out) as (keyof CacheMetricsCounters)[]) {
    (out as Record<string, number>)[k] = Math.max(0, ((a[k] as number) ?? 0) - ((b[k] as number) ?? 0));
  }
  return out;
}

const rate = (n: number, d: number) => (d > 0 ? n / d : 0);
const day = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function buildCacheInsightsViewModel(
  snapshot: CacheMetricsSnapshot | null,
  timeWindow: TimeWindowChoice = 'lifetime',
  extras: InsightsExtras = {}
): CacheInsightsViewModel {
  if (!snapshot) {
    return {
      totalReads: 0,
      totalWrites: 0,
      cacheHitRate: 0,
      readsServedWithoutNetwork: 0,
      requestsAvoidedTotal: 0,
      estimatedSavedMs: 0,
      memoryHits: 0,
      persistentHits: 0,
      entityHits: 0,
      cacheMisses: 0,
      networkFetches: 0,
      requestsAvoidedFresh: 0,
      staleServedOnError: 0,
      staleServedWhileRateLimited: 0,
      duplicateRequestsCollapsed: 0,
      entityReconstructions: 0,
      negativeCacheHits: 0,
      recoveredDuringSourceIssues: 0,
      backgroundRevalidationsStarted: 0,
      backgroundRevalidationsSucceeded: 0,
      backgroundRevalidationsFailed: 0,
      evictionsTotal: 0,
      topNamespaces: [],
      sourceMetrics: [],
      hasData: false,
      timeWindow,
      ...emptyExtras(),
      sources: [],
      namespaceStats: [],
    };
  }

  // lifetime already includes this run's events (both counters are incremented per event),
  // so it must not be added to session. Baseline = lifetime minus the counters captured at reset.
  const baselineSnap = timeWindow === 'baseline' ? snapshot.baseline : null;
  const merged =
    timeWindow === 'session'
      ? { ...snapshot.session }
      : baselineSnap
        ? diffCounters(snapshot.lifetime, baselineSnap.counters)
        : { ...snapshot.lifetime };
  const sourceStats = (src: string): SourceMetrics => {
    const cur = (snapshot.sources?.[src] ?? {}) as Partial<SourceMetrics>;
    const base = baselineSnap?.sources?.[src] as Partial<SourceMetrics> | undefined;
    const d = (k: keyof SourceMetrics) => Math.max(0, (cur[k] ?? 0) - (base?.[k] ?? 0));
    return {
      successes: d('successes'), failures: d('failures'), rateLimited: d('rateLimited'),
      staleFallbacks: d('staleFallbacks'), deferredRefreshes: d('deferredRefreshes'),
      networkFetches: d('networkFetches'), requests: d('requests'), conditionalSent: d('conditionalSent'),
      notModified: d('notModified'), notModifiedBytesKnown: d('notModifiedBytesKnown'),
      notModifiedBytesUnknown: d('notModifiedBytesUnknown'), timeouts: d('timeouts'),
      circuitOpened: d('circuitOpened'), circuitShortCircuited: d('circuitShortCircuited'),
      budgetDeferred: d('budgetDeferred'),
    };
  };
  const totalReads = merged.totalReads || 1;
  const memoryHits = merged.memoryHits;
  const persistentHits = merged.persistentHits;
  const entityHits = merged.entityHits;
  const negativeHits = merged.negativeCacheHits;
  const cacheMisses = merged.cacheMisses;
  const allHits = memoryHits + persistentHits + entityHits + negativeHits;
  const cacheHitRate = totalReads > 0 ? allHits / totalReads : 0;

  /** Reads served from cache without a synchronous network fetch. Distinct from requests avoided. */
  const readsServedWithoutNetwork = memoryHits + persistentHits + entityHits + negativeHits;

  /**
   * Network requests fully avoided (no fetch, not even in background).
   * Excludes stale-with-revalidation (background fetch still occurs).
   */
  const avoidedBudget = merged.budgetDeferred;
  const avoidedBackground =
    merged.backgroundSkippedRateLimited +
    merged.backgroundSkippedCircuitOpen +
    merged.backgroundSkippedUnhealthy;
  const requestsAvoidedTotal =
    merged.requestsAvoidedFresh +
    merged.requestsAvoidedNegative +
    merged.requestsAvoidedBySourceHealth +
    merged.requestsDeduped +
    merged.entityPageReconstructions +
    avoidedBudget +
    avoidedBackground +
    merged.refetchThrottled;

  /** Conservative estimated time saved: based on avoided count and observed/assumed network latency. */
  const networkFetches = merged.networkFetches || 1;
  const totalNetworkMs =
    timeWindow === 'session'
      ? (snapshot.sessionTiming?.totalNetworkFetchMs ?? 0)
      : (snapshot.lifetimeTiming?.totalNetworkFetchMs ?? 0);
  const avgNetworkMs = totalNetworkMs / Math.max(1, networkFetches);
  const msPerAvoided = Math.min(
    Math.max(avgNetworkMs, CONSERVATIVE_MS_PER_AVOIDED),
    MAX_MS_PER_AVOIDED
  );
  const estimatedSavedMs = Math.max(0, Math.round(requestsAvoidedTotal * msPerAvoided));

  const recoveredDuringSourceIssues =
    merged.staleServedOnError +
    merged.staleServedWhileRateLimited +
    merged.deferredRefreshes;

  const evictionsTotal =
    merged.evictionsExpired +
    merged.evictionsBroken +
    merged.evictionsNamespaceLimit +
    merged.evictionsGlobalLimit +
    merged.evictionsOrphaned;

  /** Top namespaces by usefulness: avoidedRequests*2 + hits + deduped + entityFallbacks*3. */
  const topNamespaces = Object.entries(snapshot.namespaces ?? {})
    .map(([ns, m]) => {
      const n = m as NamespaceMetrics;
      const usefulnessScore =
        (n.avoidedRequests ?? 0) * 2 +
        (n.hits ?? 0) +
        (n.deduped ?? 0) +
        (n.entityFallbacks ?? 0) * 3;
      return {
        namespace: ns,
        label: NAMESPACE_LABELS[ns] ?? ns.replace(/_/g, ' '),
        reads: n.reads ?? 0,
        hits: n.hits ?? 0,
        avoidedRequests: n.avoidedRequests ?? 0,
        usefulnessScore,
      };
    })
    .filter((x) => x.reads > 0 || x.hits > 0 || x.avoidedRequests > 0)
    .sort((a, b) => b.usefulnessScore - a.usefulnessScore)
    .slice(0, 8);

  const sourceMetrics = Object.keys(snapshot.sources ?? {}).map((src) => {
    const s = sourceStats(src);
    return {
      source: src,
      label: SOURCE_LABELS[src] ?? src,
      successes: s.successes ?? 0,
      failures: s.failures ?? 0,
      rateLimited: s.rateLimited ?? 0,
      staleFallbacks: s.staleFallbacks ?? 0,
      deferredRefreshes: s.deferredRefreshes ?? 0,
    };
  });

  const now = extras.now ?? Date.now();
  const bytesKnown = merged.notModifiedBytesKnown;
  const bytesSaved = bytesKnown + merged.notModifiedBytesUnknown * ESTIMATED_BYTES_PER_304;

  const requestsMadeBySource = Object.keys(snapshot.sources ?? {})
    .map((src) => ({
      source: src,
      label: SOURCE_LABELS[src] ?? src,
      requests: sourceStats(src).requests,
      today: snapshot.requestDays?.[src]?.[day(now)] ?? 0,
    }))
    .filter((r) => r.requests > 0 || r.today > 0)
    .sort((a, b) => b.requests - a.requests);
  const requestsByHost = Object.entries(snapshot.hosts ?? {})
    .map(([host, requests]) => ({ host, requests }))
    .sort((a, b) => b.requests - a.requests);

  const liveBySource = new Map((extras.liveSources ?? []).map((l) => [l.source, l]));
  const sourceKeys = new Set<string>([...Object.keys(snapshot.sources ?? {}), ...liveBySource.keys()]);
  const sources: LiveSourceRow[] = [...sourceKeys].map((src) => {
    const st = sourceStats(src);
    const live = liveBySource.get(src);
    const health = live?.health ?? 'healthy';
    const until = Math.max(live?.openUntil ?? 0, live?.rateLimitedUntil ?? 0);
    return {
      source: src,
      label: SOURCE_LABELS[src] ?? src,
      health: health as LiveSourceRow['health'],
      healthLabel:
        health === 'open' ? 'Circuit open' : health === 'rate_limited' ? 'Rate limited' : health === 'degraded' ? 'Degraded' : 'Healthy',
      retryInMs: health === 'open' || health === 'rate_limited' ? Math.max(0, until - now) : 0,
      backoffMs: live?.backoffMs ?? 0,
      budgetRemaining: live?.budgetRemaining ?? 0,
      budgetLimit: live?.budgetLimit ?? 0,
      requests: st.requests,
      requestsToday: snapshot.requestDays?.[src]?.[day(now)] ?? 0,
      timeouts: st.timeouts,
      conditionalSent: st.conditionalSent,
      notModified: st.notModified,
      notModifiedRatio: rate(st.notModified, st.conditionalSent),
      failures: st.failures,
      rateLimited: st.rateLimited,
      circuitOpened: st.circuitOpened,
    };
  }).sort((a, b) => b.requests - a.requests || a.source.localeCompare(b.source));

  const liveNs = new Map((extras.liveNamespaces ?? []).map((l) => [l.namespace, l]));
  const nsKeys = new Set<string>([...Object.keys(snapshot.namespaces ?? {}), ...liveNs.keys()]);
  const namespaceStats: NamespaceRow[] = [...nsKeys].map((ns) => {
    const m = (snapshot.namespaces?.[ns] ?? {}) as Partial<NamespaceMetrics>;
    const reads = (m.hits ?? 0) + (m.misses ?? 0) + (m.staleHits ?? 0) + (m.negativeHits ?? 0);
    const live = liveNs.get(ns);
    return {
      namespace: ns,
      label: NAMESPACE_LABELS[ns] ?? ns.replace(/_/g, ' '),
      reads,
      hitRate: rate((m.hits ?? 0) + (m.negativeHits ?? 0), reads),
      staleRate: rate(m.staleHits ?? 0, reads),
      missRate: rate(m.misses ?? 0, reads),
      entries: live?.entries ?? 0,
      negativeEntries: live?.negativeEntries ?? 0,
    };
  })
    .filter((n) => n.reads > 0 || n.entries > 0)
    .sort((a, b) => b.reads - a.reads || b.entries - a.entries);

  return {
    requestsMade: merged.networkRequestsMade,
    requestsMadeBySource,
    requestsByHost,
    avoidedBreakdown: {
      fresh: merged.requestsAvoidedFresh,
      negative: merged.requestsAvoidedNegative,
      sourceHealth: merged.requestsAvoidedBySourceHealth,
      deduped: merged.requestsDeduped,
      reconstructed: merged.entityPageReconstructions,
      budgetDeferred: avoidedBudget,
      backgroundSkipped: avoidedBackground,
      refetchThrottled: merged.refetchThrottled,
    },
    conditional: {
      sent: merged.conditionalRequestsSent,
      notModified: merged.conditionalNotModified,
      ratio: rate(merged.conditionalNotModified, merged.conditionalRequestsSent),
      bytesSaved,
      bytesSavedIsEstimate: merged.notModifiedBytesUnknown > 0,
    },
    circuitShortCircuited: merged.circuitShortCircuited,
    circuitOpened: merged.circuitOpened,
    sourceTimeouts: merged.sourceTimeouts,
    backoff: {
      extended: merged.ttlBackoffExtended,
      reset: merged.ttlBackoffReset,
      unchangedWritesSkipped: merged.contentUnchangedWritesSkipped,
      notifyFired: merged.notifyFired,
    },
    avoidedShare: rate(requestsAvoidedTotal, requestsAvoidedTotal + merged.networkRequestsMade),
    indexFlushes: merged.indexFlushes,
    evictions: {
      expired: merged.evictionsExpired,
      broken: merged.evictionsBroken,
      namespaceLimit: merged.evictionsNamespaceLimit,
      globalLimit: merged.evictionsGlobalLimit,
      orphaned: merged.evictionsOrphaned,
      total: evictionsTotal,
    },
    payloadsRejected: merged.payloadsRejected,
    sources,
    namespaceStats,
    totalEntries: (extras.liveNamespaces ?? []).reduce((a, n) => a + n.entries, 0),
    baselineStartedAt: snapshot.baseline?.startedAt ?? null,
    totalReads: merged.totalReads,
    totalWrites: merged.totalWrites,
    cacheHitRate,
    readsServedWithoutNetwork,
    requestsAvoidedTotal,
    estimatedSavedMs,
    memoryHits,
    persistentHits,
    entityHits,
    cacheMisses,
    networkFetches: merged.networkFetches,
    requestsAvoidedFresh: merged.requestsAvoidedFresh,
    staleServedOnError: merged.staleServedOnError,
    staleServedWhileRateLimited: merged.staleServedWhileRateLimited,
    duplicateRequestsCollapsed: merged.requestsDeduped,
    entityReconstructions: merged.entityPageReconstructions,
    negativeCacheHits: merged.negativeCacheHits,
    recoveredDuringSourceIssues,
    backgroundRevalidationsStarted: merged.backgroundRevalidationsStarted,
    backgroundRevalidationsSucceeded: merged.backgroundRevalidationsSucceeded,
    backgroundRevalidationsFailed: merged.backgroundRevalidationsFailed,
    evictionsTotal,
    topNamespaces,
    sourceMetrics,
    timeWindow,
    hasData:
      merged.totalReads > 0 ||
      merged.totalWrites > 0 ||
      merged.networkFetches > 0 ||
      merged.networkRequestsMade > 0 ||
      requestsAvoidedTotal > 0,
  };
}
