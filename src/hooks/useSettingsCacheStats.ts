import React, { useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { readLiveCacheState } from '@/cache/metrics/liveState';
import { getCacheMetricsSnapshot, buildCacheInsightsViewModel } from '@/cache/metrics';

/** "42% hit · 1.2k avoided" from lifetime metrics, or null when there is no data. */
export function formatCachePreview(vm: {
  hasData: boolean;
  cacheHitRate: number;
  requestsAvoidedTotal: number;
}): string | null {
  if (!vm.hasData) return null;
  const rate = (vm.cacheHitRate * 100).toFixed(0);
  const avoided = vm.requestsAvoidedTotal >= 1000
    ? `${(vm.requestsAvoidedTotal / 1000).toFixed(1)}k`
    : String(vm.requestsAvoidedTotal);
  return `${rate}% hit · ${avoided} avoided`;
}

/** "7 cached entries in 2 groups". */
export function formatCacheSummary(namespaces: { entries: number }[]): string {
  const total = namespaces.reduce((a, n) => a + n.entries, 0);
  return `${total} cached ${total === 1 ? 'entry' : 'entries'} in ${namespaces.length} groups`;
}

/**
 * Settings screen cache stats: the metrics preview on the Advanced row and the live entry
 * summary on "Clear API cache". Both refresh whenever the screen gains focus.
 */
export function useSettingsCacheStats() {
  const [cachePreview, setCachePreview] = useState<string | null>(null);
  const [cacheSummary, setCacheSummary] = useState<string | null>(null);

  const refreshCachePreview = () => {
    try {
      const snap = getCacheMetricsSnapshot();
      const vm = buildCacheInsightsViewModel(snap, 'lifetime');
      setCachePreview(formatCachePreview(vm));
    } catch {
      setCachePreview(null);
    }
  };

  const refreshCacheSummary = () => {
    readLiveCacheState()
      .then(({ namespaces }) => setCacheSummary(formatCacheSummary(namespaces)))
      .catch(() => setCacheSummary(null));
  };

  useFocusEffect(
    React.useCallback(() => {
      refreshCachePreview();
      refreshCacheSummary();
    }, [])
  );

  return { cachePreview, cacheSummary, refreshCacheSummary };
}
