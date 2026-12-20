import React, { useMemo, useState } from 'react';
import { View, ScrollView, ActivityIndicator } from 'react-native';
import { useCacheMetrics, buildCacheInsightsViewModel } from '@/cache/metrics';
import type { TimeWindowChoice } from '@/cache/metrics';
import { useThemeColors } from '@/hooks/useThemeColors';
import { useCacheInsightsActions } from '@/hooks/useCacheInsightsActions';
import { DetailOverlayHeader } from '@/components/overlay-header';
import { useEdgeToEdgeInsets } from '@/hooks/useEdgeToEdgeInsets';
import { ACCENT } from '@/constants/colors';
import { SPACING } from '@/constants/designTokens';
import { TimeWindowTabs } from '@/components/cache-insights/time-window-tabs';
import { CacheInsightsEmptyState } from '@/components/cache-insights/cache-insights-empty-state';
import { HitRateHero, KeyStatsRow } from '@/components/cache-insights/cache-insights-summary';
import {
  DataFlowCard,
  ResilienceCard,
  TopNamespacesCard,
  RequestsCard,
} from '@/components/cache-insights/usage-cards';
import {
  SourcesCard,
  NamespacesCard,
  EvictionsCard,
  AboutMetricsCard,
} from '@/components/cache-insights/source-cards';
import { CacheInsightsActions } from '@/components/cache-insights/cache-insights-actions';

/**
 * Cache Insights: hit rate, where data came from, requests made vs avoided, source health and
 * namespaces for the chosen time window. Cards live in src/components/cache-insights.
 */
export default function CacheInsightsScreen() {
  const [timeWindow, setTimeWindow] = useState<TimeWindowChoice>('lifetime');
  const { snapshot, refresh, isLoading, live } = useCacheMetrics();
  const vm = useMemo(
    () => buildCacheInsightsViewModel(snapshot, timeWindow, {
      liveSources: live.sources,
      liveNamespaces: live.namespaces,
    }),
    [snapshot, timeWindow, live]
  );
  const { bg, hex } = useThemeColors();
  const { overlayHeaderHeight, tabBarHeight } = useEdgeToEdgeInsets();
  const { handleCopySummary, handleStartBaseline, handleReset } = useCacheInsightsActions({
    vm,
    refresh,
    setTimeWindow,
  });

  return (
    <View className={`flex-1 ${bg}`}>
      <DetailOverlayHeader title="Cache Insights" />

      <ScrollView
        style={{ flex: 1, backgroundColor: hex.bg }}
        contentContainerStyle={{
          paddingHorizontal: SPACING.base,
          paddingTop: overlayHeaderHeight - 56,
          paddingBottom: tabBarHeight + 40,
        }}
        showsVerticalScrollIndicator={false}
      >
        {isLoading ? (
          <View style={{ paddingVertical: 48, alignItems: 'center' }}>
            <ActivityIndicator size="large" color={ACCENT.primary} />
          </View>
        ) : !vm.hasData ? (
          <CacheInsightsEmptyState />
        ) : (
          <>
            <TimeWindowTabs value={timeWindow} onChange={setTimeWindow} />
            <HitRateHero rate={vm.cacheHitRate} lastUpdated={snapshot?.lastUpdated} />
            <KeyStatsRow vm={vm} />
            <DataFlowCard vm={vm} />
            <ResilienceCard vm={vm} />
            <TopNamespacesCard vm={vm} />
            <RequestsCard vm={vm} />
            <SourcesCard vm={vm} />
            <NamespacesCard vm={vm} />
            <EvictionsCard vm={vm} />
            <AboutMetricsCard />
            <CacheInsightsActions
              onRefresh={refresh}
              onStartBaseline={handleStartBaseline}
              onCopy={handleCopySummary}
              onReset={handleReset}
            />
          </>
        )}
      </ScrollView>
    </View>
  );
}
