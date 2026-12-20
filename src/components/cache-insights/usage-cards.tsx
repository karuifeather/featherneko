import React from 'react';
import { View, Text } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faDatabase, faShieldHalved, faLayerGroup, faGlobe, faBolt } from '@fortawesome/free-solid-svg-icons';
import type { CacheInsightsViewModel } from '@/cache/metrics';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { RADIUS, SPACING } from '@/constants/designTokens';
import { Card, CardTitle, KeyRows, Pill, StatCard } from '@/components/cache-insights/cache-insights-ui';
import { DataFlowBar } from '@/components/cache-insights/data-flow-bar';
import { formatNumber, formatBytes, pct } from '@/components/cache-insights/format';

type VmProps = { vm: CacheInsightsViewModel };

/** "Where data came from": memory / disk / entity / network / miss split. */
export function DataFlowCard({ vm }: VmProps) {
  const { hex } = useThemeColors();
  return (
    <Card>
      <CardTitle icon={faDatabase} title="Where data came from" />
      <DataFlowBar vm={vm} hex={hex} />
    </Card>
  );
}

/** Deduped / reconstructed / negative hits / recovered pills. */
export function ResilienceCard({ vm }: VmProps) {
  const { hex } = useThemeColors();
  return (
    <Card>
      <CardTitle icon={faShieldHalved} title="Resilience" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {vm.duplicateRequestsCollapsed > 0 && (
          <Pill label={`${formatNumber(vm.duplicateRequestsCollapsed)} deduped`} />
        )}
        {vm.entityReconstructions > 0 && (
          <Pill label={`${formatNumber(vm.entityReconstructions)} reconstructed`} />
        )}
        {vm.negativeCacheHits > 0 && (
          <Pill label={`${formatNumber(vm.negativeCacheHits)} negative hits`} />
        )}
        {vm.recoveredDuringSourceIssues > 0 && (
          <Pill label={`${formatNumber(vm.recoveredDuringSourceIssues)} recovered`} accent />
        )}
        {vm.duplicateRequestsCollapsed === 0 &&
          vm.entityReconstructions === 0 &&
          vm.negativeCacheHits === 0 &&
          vm.recoveredDuringSourceIssues === 0 && (
            <Text style={{ fontSize: 13, color: hex.textSecondary }}>No resilience events yet</Text>
          )}
      </View>
    </Card>
  );
}

/** Top 5 namespaces by hits. Renders nothing when there are none. */
export function TopNamespacesCard({ vm }: VmProps) {
  const { hex } = useThemeColors();
  if (vm.topNamespaces.length === 0) return null;
  return (
    <Card>
      <CardTitle icon={faLayerGroup} title="Top namespaces" />
      <View style={{ gap: 6 }}>
        {vm.topNamespaces.slice(0, 5).map((ns) => (
          <View
            key={ns.namespace}
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingVertical: 8,
              paddingHorizontal: 10,
              backgroundColor: hex.surface,
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: hex.border,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: '500', color: hex.text }} numberOfLines={1}>
              {ns.label}
            </Text>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Text style={{ fontSize: 12, color: hex.textSecondary }}>{formatNumber(ns.hits)} hits</Text>
              <Text style={{ fontSize: 12, fontWeight: '600', color: ACCENT.primary }}>
                {formatNumber(ns.avoidedRequests)} avoided
              </Text>
            </View>
          </View>
        ))}
      </View>
    </Card>
  );
}

/** Requests made vs avoided, per source / host, and the avoided breakdown. */
export function RequestsCard({ vm }: VmProps) {
  const { hex } = useThemeColors();
  return (
    <Card>
      <CardTitle icon={faGlobe} title="Requests made vs avoided" />
      <View style={{ flexDirection: 'row', gap: SPACING.sm, marginBottom: SPACING.md }}>
        <StatCard
          icon={<FontAwesomeIcon icon={faGlobe} size={12} color={ACCENT.primary} />}
          label="Made"
          value={formatNumber(vm.requestsMade)}
          sublabel="real network calls"
        />
        <StatCard
          icon={<FontAwesomeIcon icon={faBolt} size={12} color={ACCENT.primary} />}
          label="Avoided"
          value={formatNumber(vm.requestsAvoidedTotal)}
          sublabel={`${pct(vm.avoidedShare)} of demand`}
          accent
        />
        <StatCard
          icon={<FontAwesomeIcon icon={faDatabase} size={12} color={ACCENT.primary} />}
          label="304 saved"
          value={`${vm.conditional.bytesSavedIsEstimate ? '~' : ''}${formatBytes(vm.conditional.bytesSaved)}`}
          sublabel={`${formatNumber(vm.conditional.notModified)} not modified`}
        />
      </View>
      {vm.requestsMadeBySource.length > 0 && (
        <KeyRows
          rows={vm.requestsMadeBySource.map((r) => [r.label, `${formatNumber(r.requests)}${r.today ? ` (${formatNumber(r.today)} today)` : ''}`])}
        />
      )}
      {vm.requestsByHost.length > 0 && (
        <View style={{ marginTop: SPACING.sm }}>
          <KeyRows rows={vm.requestsByHost.slice(0, 6).map((h) => [h.host, formatNumber(h.requests)])} dim />
        </View>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: SPACING.md }}>
        {[
          ['fresh', vm.avoidedBreakdown.fresh],
          ['negative', vm.avoidedBreakdown.negative],
          ['source health', vm.avoidedBreakdown.sourceHealth],
          ['deduped', vm.avoidedBreakdown.deduped],
          ['reconstructed', vm.avoidedBreakdown.reconstructed],
          ['budget deferred', vm.avoidedBreakdown.budgetDeferred],
          ['background skipped', vm.avoidedBreakdown.backgroundSkipped],
          ['throttled', vm.avoidedBreakdown.refetchThrottled],
        ]
          .filter(([, n]) => (n as number) > 0)
          .map(([l, n]) => (
            <Pill key={l as string} label={`${formatNumber(n as number)} ${l}`} />
          ))}
        {vm.backoff.extended > 0 && <Pill label={`${formatNumber(vm.backoff.extended)} backoff extended`} accent />}
      </View>
      <Text style={{ fontSize: 11, color: hex.textTertiary, marginTop: SPACING.sm, lineHeight: 16 }}>
        304s still count as made requests (body skipped). Backoff reduces future requests.
      </Text>
    </Card>
  );
}
