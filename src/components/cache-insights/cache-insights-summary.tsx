import React from 'react';
import { View, Text } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faBolt, faGlobe, faClock } from '@fortawesome/free-solid-svg-icons';
import type { CacheInsightsViewModel } from '@/cache/metrics';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { SPACING } from '@/constants/designTokens';
import { HitRateGauge } from '@/components/cache-insights/hit-rate-gauge';
import { StatCard } from '@/components/cache-insights/cache-insights-ui';
import { formatNumber, formatMs, formatRelativeTime } from '@/components/cache-insights/format';

/** Hit rate gauge with "Updated N min ago" under it. */
export function HitRateHero({ rate, lastUpdated }: { rate: number; lastUpdated?: number }) {
  const { hex } = useThemeColors();
  return (
    <View
      style={{
        alignItems: 'center',
        paddingVertical: SPACING.lg,
        marginBottom: SPACING.lg,
      }}
    >
      <HitRateGauge rate={rate} color={ACCENT.primary} />
      {lastUpdated && (
        <Text style={{ fontSize: 11, color: hex.textTertiary, marginTop: SPACING.sm }}>
          Updated {formatRelativeTime(Date.now() - lastUpdated)}
        </Text>
      )}
    </View>
  );
}

/** Served from cache / requests avoided / time saved. */
export function KeyStatsRow({ vm }: { vm: CacheInsightsViewModel }) {
  return (
    <View style={{ flexDirection: 'row', gap: SPACING.sm, marginBottom: SPACING.xl }}>
      <StatCard
        icon={<FontAwesomeIcon icon={faBolt} size={12} color={ACCENT.primary} />}
        label="Served from cache"
        value={formatNumber(vm.readsServedWithoutNetwork)}
        sublabel="no network wait"
      />
      <StatCard
        icon={<FontAwesomeIcon icon={faGlobe} size={12} color={ACCENT.primary} />}
        label="Requests avoided"
        value={formatNumber(vm.requestsAvoidedTotal)}
        sublabel="no fetch at all"
      />
      <StatCard
        icon={<FontAwesomeIcon icon={faClock} size={12} color={ACCENT.primary} />}
        label="Time saved"
        value={formatMs(vm.estimatedSavedMs)}
        sublabel="approx. load time"
      />
    </View>
  );
}
