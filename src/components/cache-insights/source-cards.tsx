import React from 'react';
import { View, Text } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faServer, faLayerGroup, faTrashAlt, faInfoCircle } from '@fortawesome/free-solid-svg-icons';
import type { CacheInsightsViewModel } from '@/cache/metrics';
import { useThemeColors } from '@/hooks/useThemeColors';
import { SEMANTIC } from '@/constants/colors';
import { RADIUS, SPACING } from '@/constants/designTokens';
import { Card, CardTitle, KeyRows } from '@/components/cache-insights/cache-insights-ui';
import { formatNumber, formatCountdown, pct } from '@/components/cache-insights/format';

type VmProps = { vm: CacheInsightsViewModel };

/** Per-source health, budget and request counts. Renders nothing without sources. */
export function SourcesCard({ vm }: VmProps) {
  const { hex } = useThemeColors();
  if (vm.sources.length === 0) return null;
  return (
    <Card>
      <CardTitle icon={faServer} title="Sources" />
      <View style={{ gap: SPACING.sm }}>
        {vm.sources.map((src) => {
          const color =
            src.health === 'healthy'
              ? SEMANTIC.success
              : src.health === 'degraded' || src.health === 'rate_limited'
                ? SEMANTIC.warning
                : SEMANTIC.destructive;
          return (
            <View
              key={src.source}
              style={{
                padding: 10,
                backgroundColor: hex.surface,
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: hex.border,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 14, fontWeight: '600', color: hex.text }}>{src.label}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
                  <Text style={{ fontSize: 12, color }}>
                    {src.healthLabel}
                    {src.retryInMs > 0 ? ` · ${formatCountdown(src.retryInMs)}` : ''}
                  </Text>
                </View>
              </View>
              <Text style={{ fontSize: 12, color: hex.textSecondary, marginTop: 4 }}>
                {src.budgetLimit > 0 ? `Budget ${Math.max(0, Math.round(src.budgetRemaining))}/${src.budgetLimit} per min · ` : ''}
                {formatNumber(src.requestsToday)} today · {formatNumber(src.requests)} total
              </Text>
              <Text style={{ fontSize: 12, color: hex.textTertiary, marginTop: 2 }}>
                {src.timeouts} timeouts · {src.conditionalSent > 0 ? `${pct(src.notModifiedRatio)} 304 (${src.notModified}/${src.conditionalSent})` : 'no conditional'}
                {src.backoffMs > 0 ? ` · backoff ${formatCountdown(src.backoffMs)}` : ''}
                {src.failures > 0 ? ` · ${src.failures} fail` : ''}
                {src.rateLimited > 0 ? ` · ${src.rateLimited} 429` : ''}
              </Text>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

/** Per-namespace hit / stale / miss rates (first 12). Renders nothing without namespaces. */
export function NamespacesCard({ vm }: VmProps) {
  const { hex } = useThemeColors();
  if (vm.namespaceStats.length === 0) return null;
  return (
    <Card>
      <CardTitle icon={faLayerGroup} title="Namespaces" />
      <Text style={{ fontSize: 12, color: hex.textSecondary, marginBottom: SPACING.sm }}>
        {formatNumber(vm.totalEntries)} cached entries
      </Text>
      <View style={{ gap: 4 }}>
        {vm.namespaceStats.slice(0, 12).map((n) => (
          <View key={n.namespace} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 }}>
            <Text style={{ fontSize: 12, color: hex.text, flex: 1 }} numberOfLines={1}>
              {n.label}
            </Text>
            <Text style={{ fontSize: 11, color: hex.textSecondary }}>
              {pct(n.hitRate)} hit · {pct(n.staleRate)} stale · {pct(n.missRate)} miss · {n.entries}
            </Text>
          </View>
        ))}
      </View>
    </Card>
  );
}

/** Eviction counters, index flushes and rejected payloads. */
export function EvictionsCard({ vm }: VmProps) {
  return (
    <Card>
      <CardTitle icon={faTrashAlt} title="Evictions and index" />
      <KeyRows
        rows={[
          ['Expired', formatNumber(vm.evictions.expired)],
          ['Over namespace limit', formatNumber(vm.evictions.namespaceLimit)],
          ['Over global limit', formatNumber(vm.evictions.globalLimit)],
          ['Broken', formatNumber(vm.evictions.broken)],
          ['Orphaned', formatNumber(vm.evictions.orphaned)],
          ['Index flushes', formatNumber(vm.indexFlushes)],
          ['Rejected payloads', formatNumber(vm.payloadsRejected)],
        ]}
      />
    </Card>
  );
}

/** Explains the time windows and what resetting does. */
export function AboutMetricsCard() {
  const { hex } = useThemeColors();
  return (
    <View
      style={{
        backgroundColor: hex.elevated,
        borderRadius: RADIUS.lg,
        padding: SPACING.base,
        marginBottom: SPACING.base,
        borderWidth: 1,
        borderColor: hex.border,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: SPACING.sm }}>
        <FontAwesomeIcon icon={faInfoCircle} size={14} color={hex.textTertiary} />
        <Text style={{ fontSize: 12, fontWeight: '600', color: hex.textSecondary }}>
          About these numbers
        </Text>
      </View>
      <Text style={{ fontSize: 12, color: hex.textTertiary, lineHeight: 18 }}>
        Session = since app launch. Lifetime = persisted across restarts. Baseline = since you last pressed Baseline (measure a fixed flow). Saved time is estimated from
        observed network latency. Clearing metrics resets counters but does not clear cached data.
      </Text>
    </View>
  );
}
