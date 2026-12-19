/**
 * Tests for the cache metrics subsystem.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  recordCacheMetric,
  getCacheMetricsSnapshot,
  resetSessionMetrics,
  resetCacheMetrics,
  clearPersistedMetrics,
} from '../metrics';
import { loadPersistedMetrics } from '../metrics/cacheMetricsPersistence';
import {
  getLifetimeForPersistence,
  hydrateLifetimeFromPersistence,
  resetLifetimeMetrics,
} from '../metrics/cacheMetricsStore';
import { resetBaseline } from '../metrics';
import { buildCacheInsightsViewModel } from '../metrics/buildCacheInsightsViewModel';

describe('cache metrics', () => {
  beforeEach(async () => {
    resetSessionMetrics();
    resetLifetimeMetrics();
    await clearPersistedMetrics();
  });

  describe('collection', () => {
    it('memory hit increments correct counters', () => {
      recordCacheMetric('memory_hit', { namespace: 'HOME_FEED' });
      const s = getCacheMetricsSnapshot();
      expect(s.session.memoryHits).toBe(1);
      expect(s.session.totalReads).toBe(1);
    });

    it('persistent hit increments correct counters', () => {
      recordCacheMetric('persistent_hit', { namespace: 'KITSU_EPISODES_PAGE' });
      const s = getCacheMetricsSnapshot();
      expect(s.session.persistentHits).toBe(1);
      expect(s.session.totalReads).toBe(1);
    });

    it('entity hit increments correct counters', () => {
      recordCacheMetric('entity_hit', { namespace: 'ANIME_MEDIA_STABLE' });
      const s = getCacheMetricsSnapshot();
      expect(s.session.entityHits).toBe(1);
      expect(s.session.totalReads).toBe(1);
    });

    it('cache miss increments correct counters', () => {
      recordCacheMetric('cache_miss', { namespace: 'STREAMING_SERIES' });
      const s = getCacheMetricsSnapshot();
      expect(s.session.cacheMisses).toBe(1);
      expect(s.session.totalReads).toBe(1);
    });

    it('negative hit increments correct counters', () => {
      recordCacheMetric('negative_hit', { namespace: 'SLUG_RESOLUTION' });
      const s = getCacheMetricsSnapshot();
      expect(s.session.negativeCacheHits).toBe(1);
      expect(s.session.totalReads).toBe(1);
    });

    it('stale served on error increments correct counters', () => {
      recordCacheMetric('stale_served_on_error', { namespace: 'ANILIST_FEED', source: 'anilist' });
      const s = getCacheMetricsSnapshot();
      expect(s.session.staleServedOnError).toBe(1);
    });

    it('request deduped increments correct counters', () => {
      recordCacheMetric('request_deduped', { namespace: 'HOME_FEED' });
      const s = getCacheMetricsSnapshot();
      expect(s.session.requestsDeduped).toBe(1);
    });

    it('episode page reconstructed increments correct counters', () => {
      recordCacheMetric('episode_page_reconstructed_from_entities', {
        namespace: 'KITSU_EPISODES_PAGE',
      });
      const s = getCacheMetricsSnapshot();
      expect(s.session.entityPageReconstructions).toBe(1);
    });

    it('eviction with delta increments correctly', () => {
      recordCacheMetric('eviction_expired', { delta: 5 });
      const s = getCacheMetricsSnapshot();
      expect(s.session.evictionsExpired).toBe(5);
    });

    it('refresh_deferred_source_health increments correct counters', () => {
      recordCacheMetric('refresh_deferred_source_health', { namespace: 'HOME_FEED', source: 'anilist' });
      const s = getCacheMetricsSnapshot();
      expect(s.session.deferredRefreshes).toBe(1);
    });

    it('legacy_cache_fallback_used increments correct counters', () => {
      recordCacheMetric('legacy_cache_fallback_used', {});
      const s = getCacheMetricsSnapshot();
      expect(s.session.legacyFallbackReads).toBe(1);
    });

    it('eviction_broken increments correct counters', () => {
      recordCacheMetric('eviction_broken', { delta: 2 });
      const s = getCacheMetricsSnapshot();
      expect(s.session.evictionsBroken).toBe(2);
    });
  });

  describe('persistence', () => {
    it('lifetime metrics persist and reload correctly', () => {
      recordCacheMetric('memory_hit', { namespace: 'HOME_FEED' });
      recordCacheMetric('cache_write', { namespace: 'HOME_FEED' });
      const data = getLifetimeForPersistence();
      hydrateLifetimeFromPersistence(data);
      resetSessionMetrics();
      const s = getCacheMetricsSnapshot();
      expect(s.lifetime.memoryHits).toBe(1);
      expect(s.lifetime.totalWrites).toBe(1);
    });

    it('session metrics reset on reset', () => {
      recordCacheMetric('memory_hit', { namespace: 'HOME_FEED' });
      resetSessionMetrics();
      const s = getCacheMetricsSnapshot();
      expect(s.session.memoryHits).toBe(0);
    });

    it('resetCacheMetrics clears stored metrics', async () => {
      recordCacheMetric('memory_hit', { namespace: 'HOME_FEED' });
      await resetCacheMetrics();
      const s = getCacheMetricsSnapshot();
      expect(s.session.memoryHits).toBe(0);
      expect(s.lifetime.memoryHits).toBe(0);
    });
  });

  describe('derived metrics', () => {
    it('hit rate calculation is correct', () => {
      recordCacheMetric('memory_hit', { namespace: 'HOME_FEED' });
      recordCacheMetric('memory_hit', { namespace: 'HOME_FEED' });
      recordCacheMetric('cache_miss', { namespace: 'HOME_FEED' });
      const vm = buildCacheInsightsViewModel(getCacheMetricsSnapshot());
      expect(vm.totalReads).toBeGreaterThanOrEqual(3);
      expect(vm.cacheHitRate).toBeGreaterThan(0);
      expect(vm.cacheHitRate).toBeLessThanOrEqual(1);
    });

    it('requests avoided calculation aggregates correctly', () => {
      recordCacheMetric('request_avoided_fresh', { namespace: 'ANILIST_FEED' });
      recordCacheMetric('request_deduped', { namespace: 'HOME_FEED' });
      recordCacheMetric('episode_page_reconstructed_from_entities', {
        namespace: 'KITSU_EPISODES_PAGE',
      });
      const vm = buildCacheInsightsViewModel(getCacheMetricsSnapshot());
      expect(vm.requestsAvoidedTotal).toBeGreaterThanOrEqual(3);
    });

    it('top namespaces sorting works', () => {
      recordCacheMetric('memory_hit', { namespace: 'HOME_FEED' });
      recordCacheMetric('request_avoided_fresh', { namespace: 'STREAMING_SERIES' });
      recordCacheMetric('request_avoided_fresh', { namespace: 'STREAMING_SERIES' });
      const vm = buildCacheInsightsViewModel(getCacheMetricsSnapshot());
      expect(vm.topNamespaces.length).toBeGreaterThanOrEqual(2);
      const top = vm.topNamespaces[0];
      expect(top.namespace).toBe('STREAMING_SERIES');
      expect(top.avoidedRequests).toBe(2);
    });

    it('estimated time saved never goes negative', () => {
      recordCacheMetric('request_avoided_fresh', { namespace: 'HOME_FEED' });
      const vm = buildCacheInsightsViewModel(getCacheMetricsSnapshot());
      expect(vm.estimatedSavedMs).toBeGreaterThanOrEqual(0);
    });

    it('recoveredDuringSourceIssues aggregates correctly', () => {
      recordCacheMetric('stale_served_on_error', { source: 'anilist' });
      recordCacheMetric('stale_served_while_rate_limited', { source: 'kitsu' });
      recordCacheMetric('refresh_deferred_source_health', { source: 'anilist' });
      const vm = buildCacheInsightsViewModel(getCacheMetricsSnapshot(), 'session');
      expect(vm.recoveredDuringSourceIssues).toBe(3);
    });

    it('session vs lifetime switching changes view model', () => {
      recordCacheMetric('memory_hit', { namespace: 'HOME_FEED' });
      const snapshot = getCacheMetricsSnapshot();
      const vmSession = buildCacheInsightsViewModel(snapshot, 'session');
      const vmLifetime = buildCacheInsightsViewModel(snapshot, 'lifetime');
      expect(vmSession.timeWindow).toBe('session');
      expect(vmLifetime.timeWindow).toBe('lifetime');
    });

    it('zero-state view model has hasData false', () => {
      const vm = buildCacheInsightsViewModel(null);
      expect(vm.hasData).toBe(false);
      expect(vm.totalReads).toBe(0);
      expect(vm.requestsAvoidedTotal).toBe(0);
    });
  });

  describe('persistence hardening', () => {
    it('malformed stored metrics fail safely', async () => {
      await AsyncStorage.setItem('featherneko_cache_metrics_v1', 'invalid json');
      await loadPersistedMetrics();
      const s = getCacheMetricsSnapshot();
      expect(s.lifetime.totalReads).toBe(0);
    });
  });

  describe('phase 0 baseline and new events', () => {
    it('counts requests per source, day and host (bounded)', () => {
      recordCacheMetric('network_request_sent', { source: 'kitsu', host: 'kitsu.io' });
      recordCacheMetric('network_request_sent', { source: 'kitsu', host: 'kitsu.io' });
      recordCacheMetric('network_request_sent', { source: 'anilist' });
      for (let i = 0; i < 60; i++) recordCacheMetric('network_request_sent', { source: 'provider', host: `h${i}.example` });
      const s = getCacheMetricsSnapshot();
      expect(s.session.networkRequestsMade).toBe(63);
      expect(s.sources.kitsu.requests).toBe(2);
      expect(Object.values(s.requestDays.kitsu)).toEqual([2]);
      expect(s.hosts['kitsu.io']).toBe(2);
      expect(Object.keys(s.hosts).length).toBeLessThanOrEqual(41);
      expect(s.hosts.other).toBeGreaterThan(0);
    });

    it('counts all new events', () => {
      const ev = [
        'conditional_request_sent', 'circuit_opened', 'circuit_short_circuited', 'budget_deferred',
        'source_timeout', 'background_revalidate_skipped_rate_limited',
        'background_revalidate_skipped_circuit_open', 'background_revalidate_skipped_unhealthy',
        'background_revalidate_skipped_inflight', 'ttl_backoff_extended', 'ttl_backoff_reset',
        'content_unchanged_write_skipped', 'notify_fired', 'index_flush', 'eviction_orphaned',
        'refetch_throttled', 'payload_rejected',
      ] as const;
      for (const e of ev) recordCacheMetric(e, { source: 'jikan', namespace: 'JIKAN_FORUM_LIST' });
      const c = getCacheMetricsSnapshot().session;
      expect([
        c.conditionalRequestsSent, c.circuitOpened, c.circuitShortCircuited, c.budgetDeferred,
        c.sourceTimeouts, c.backgroundSkippedRateLimited, c.backgroundSkippedCircuitOpen,
        c.backgroundSkippedUnhealthy, c.backgroundSkippedInflight, c.ttlBackoffExtended,
        c.ttlBackoffReset, c.contentUnchangedWritesSkipped, c.notifyFired, c.indexFlushes,
        c.evictionsOrphaned, c.refetchThrottled, c.payloadsRejected,
      ].every((n) => n === 1)).toBe(true);
      const j = getCacheMetricsSnapshot().sources.jikan;
      expect(j.timeouts).toBe(1);
      expect(j.circuitOpened).toBe(1);
    });

    it('a 304 is counted once, not twice, and is not a fully avoided request', () => {
      recordCacheMetric('conditional_request_sent', { source: 'kitsu' });
      recordCacheMetric('conditional_not_modified', { source: 'kitsu', bytes: 20000 });
      recordCacheMetric('not_modified_ttl_refreshed', { source: 'kitsu' });
      const vm = buildCacheInsightsViewModel(getCacheMetricsSnapshot(), 'session');
      expect(vm.conditional.notModified).toBe(1);
      expect(vm.conditional.ratio).toBe(1);
      expect(vm.conditional.bytesSaved).toBe(20000);
      expect(vm.conditional.bytesSavedIsEstimate).toBe(false);
      expect(vm.requestsAvoidedTotal).toBe(0);
    });

    it('estimates bytes for 304s without a known size', () => {
      recordCacheMetric('conditional_not_modified', { source: 'kitsu' });
      const vm = buildCacheInsightsViewModel(getCacheMetricsSnapshot(), 'session');
      expect(vm.conditional.bytesSaved).toBeGreaterThan(0);
      expect(vm.conditional.bytesSavedIsEstimate).toBe(true);
    });

    it('avoided total sums its breakdown without double counting', () => {
      recordCacheMetric('request_avoided_fresh', { namespace: 'A' });
      recordCacheMetric('budget_deferred', { source: 'anilist' });
      recordCacheMetric('background_revalidate_skipped_circuit_open', { source: 'jikan' });
      recordCacheMetric('background_revalidate_skipped_inflight', {});
      recordCacheMetric('refetch_throttled', { namespace: 'A' });
      recordCacheMetric('circuit_short_circuited', { source: 'jikan' });
      recordCacheMetric('ttl_backoff_extended', { namespace: 'A' });
      const vm = buildCacheInsightsViewModel(getCacheMetricsSnapshot(), 'session');
      const b = vm.avoidedBreakdown;
      expect(vm.requestsAvoidedTotal).toBe(
        b.fresh + b.negative + b.sourceHealth + b.deduped + b.reconstructed + b.budgetDeferred + b.backgroundSkipped + b.refetchThrottled
      );
      expect(vm.requestsAvoidedTotal).toBe(4);
      expect(vm.circuitShortCircuited).toBe(1);
      expect(vm.backoff.extended).toBe(1);
    });

    it('baseline window shows only activity since resetBaseline', async () => {
      recordCacheMetric('network_request_sent', { source: 'anilist' });
      await resetBaseline();
      recordCacheMetric('network_request_sent', { source: 'anilist' });
      recordCacheMetric('network_request_sent', { source: 'kitsu' });
      const snap = getCacheMetricsSnapshot();
      const vm = buildCacheInsightsViewModel(snap, 'baseline');
      expect(vm.requestsMade).toBe(2);
      expect(vm.requestsMadeBySource.find((r) => r.source === 'anilist')?.requests).toBe(1);
      expect(vm.baselineStartedAt).not.toBeNull();
      expect(buildCacheInsightsViewModel(snap, 'lifetime').requestsMade).toBe(3);
    });

    it('baseline survives persist and reload', async () => {
      recordCacheMetric('network_request_sent', { source: 'anilist' });
      await resetBaseline();
      const data = getLifetimeForPersistence();
      expect(data.baseline).not.toBeNull();
      hydrateLifetimeFromPersistence(data);
      expect(getCacheMetricsSnapshot().baseline?.counters.networkRequestsMade).toBe(1);
    });

    it('view model joins live source state and namespace entries', () => {
      recordCacheMetric('memory_hit', { namespace: 'HOME_FEED' });
      recordCacheMetric('stale_hit', { namespace: 'HOME_FEED' });
      recordCacheMetric('cache_miss', { namespace: 'HOME_FEED' });
      recordCacheMetric('conditional_request_sent', { source: 'kitsu' });
      recordCacheMetric('conditional_not_modified', { source: 'kitsu' });
      const now = 1_000_000;
      const vm = buildCacheInsightsViewModel(getCacheMetricsSnapshot(), 'session', {
        now,
        liveSources: [
          { source: 'jikan', health: 'open', openUntil: now + 30_000, rateLimitedUntil: 0, backoffMs: 60_000, budgetRemaining: 10, budgetLimit: 60 },
          { source: 'kitsu', health: 'healthy', openUntil: 0, rateLimitedUntil: 0, backoffMs: 0, budgetRemaining: 100, budgetLimit: 120 },
        ],
        liveNamespaces: [{ namespace: 'HOME_FEED', entries: 5, negativeEntries: 1 }],
      });
      const jikan = vm.sources.find((x) => x.source === 'jikan');
      expect(jikan?.health).toBe('open');
      expect(jikan?.retryInMs).toBe(30_000);
      expect(jikan?.budgetLimit).toBe(60);
      expect(vm.sources.find((x) => x.source === 'kitsu')?.notModifiedRatio).toBe(1);
      const ns = vm.namespaceStats.find((n) => n.namespace === 'HOME_FEED');
      expect(ns?.entries).toBe(5);
      expect(ns?.missRate).toBeCloseTo(1 / 3);
      expect(vm.totalEntries).toBe(5);
    });

    it('lifetime window does not double count the session', () => {
      recordCacheMetric('memory_hit', { namespace: 'HOME_FEED' });
      const vm = buildCacheInsightsViewModel(getCacheMetricsSnapshot(), 'lifetime');
      expect(vm.memoryHits).toBe(1);
    });
  });
});
