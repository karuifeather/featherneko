import { Alert, Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { resetCacheMetrics, resetBaseline } from '@/cache/metrics';
import type { CacheInsightsViewModel, TimeWindowChoice } from '@/cache/metrics';
import { formatNumber } from '@/components/cache-insights/format';

/** Plain-text summary copied by the Cache Insights "Copy" button. */
export function buildCacheInsightsSummary(vm: CacheInsightsViewModel): string {
  const lines: string[] = [
    'Cache Insights',
    `Cache hit rate: ${(vm.cacheHitRate * 100).toFixed(1)}%`,
    `Reads served from cache: ${formatNumber(vm.readsServedWithoutNetwork)}`,
    `Requests fully avoided: ${formatNumber(vm.requestsAvoidedTotal)}`,
    `Requests made: ${formatNumber(vm.requestsMade)}`,
    ...vm.requestsMadeBySource.map((r) => `  ${r.label}: ${r.requests}`),
    `304 not modified: ${vm.conditional.notModified}/${vm.conditional.sent}`,
    `Recovered during source issues: ${formatNumber(vm.recoveredDuringSourceIssues)}`,
    `Top namespaces: ${vm.topNamespaces.slice(0, 3).map((n) => n.label).join(', ')}`,
  ];
  return lines.join('\n');
}

/**
 * Cache Insights buttons: copy summary, start a baseline, and reset metrics (with a confirm;
 * window.confirm / window.alert on web).
 */
export function useCacheInsightsActions({
  vm,
  refresh,
  setTimeWindow,
}: {
  vm: CacheInsightsViewModel;
  refresh: () => void;
  setTimeWindow: (w: TimeWindowChoice) => void;
}) {
  const handleCopySummary = async () => {
    if (!vm.hasData) return;
    await Clipboard.setStringAsync(buildCacheInsightsSummary(vm));
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
  };

  const handleStartBaseline = async () => {
    await resetBaseline();
    setTimeWindow('baseline');
    refresh();
    if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const performReset = async () => {
    try {
      await resetCacheMetrics();
      refresh();
    } catch {
      if (Platform.OS === 'web') {
        window.alert('Failed to reset cache metrics.');
      } else {
        Alert.alert('Error', 'Failed to reset cache metrics.');
      }
    }
  };

  const handleReset = () => {
    const message =
      'This will clear all cache metrics (session and lifetime). Cache contents are not affected.';
    if (Platform.OS === 'web') {
      if (window.confirm(`Reset cache metrics\n\n${message}`)) {
        performReset();
      }
    } else {
      Alert.alert('Reset cache metrics', message, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Reset', style: 'destructive', onPress: () => performReset() },
      ]);
    }
  };

  return { handleCopySummary, handleStartBaseline, handleReset };
}
