import React, { useEffect, useState } from 'react';
import { Alert, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChevronLeft, faChevronRight, faChartLine, faHeartPulse } from '@fortawesome/free-solid-svg-icons';
import { LocalServerStatusBlock } from '@/components/settings/local-server-status-block';
import { SourceStatusList } from '@/components/settings/source-status-list';
import { SettingsRow } from '@/components/ui/settings-row';
import { readLiveCacheState } from '@/cache/metrics/liveState';
import { resetSourceState } from '@/cache/clearActions';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { RADIUS, TYPOGRAPHY } from '@/constants/designTokens';

export default function AdvancedSettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { bg, hex } = useThemeColors();
  const [summary, setSummary] = useState<string | null>(null);

  const refreshSummary = () => {
    readLiveCacheState()
      .then(({ namespaces }) => {
        const total = namespaces.reduce((a, n) => a + n.entries, 0);
        setSummary(`${total} cached ${total === 1 ? 'entry' : 'entries'}`);
      })
      .catch(() => setSummary(null));
  };

  useEffect(() => {
    refreshSummary();
  }, []);

  const handleResetSourceHealth = async () => {
    await resetSourceState();
    refreshSummary();
    Alert.alert('Source health reset', 'Circuit breakers and request budgets were cleared.');
  };

  const header = (label: string) => (
    <Text
      style={{
        fontSize: TYPOGRAPHY.caption.fontSize,
        fontWeight: '600',
        color: hex.textTertiary,
        textTransform: 'uppercase',
        letterSpacing: 0.8,
        marginBottom: 10,
        marginTop: 20,
      }}
    >
      {label}
    </Text>
  );

  return (
    <View className={`flex-1 ${bg}`} style={{ paddingTop: insets.top }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8 }}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}
          accessibilityLabel="Go back"
          accessibilityRole="button"
        >
          <FontAwesomeIcon icon={faChevronLeft} size={18} color={hex.text} />
        </TouchableOpacity>
        <Text style={{ fontSize: 20, fontWeight: '700', color: hex.text, marginLeft: 6 }}>Advanced</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 0, paddingBottom: insets.bottom + 40 }}>
        {header('Cache insights')}
        <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden', paddingHorizontal: 12 }}>
          <SettingsRow
            icon={<FontAwesomeIcon icon={faChartLine} color={ACCENT.primary} size={18} />}
            title="Cache Insights"
            subtitle={summary ? `Hit rate, requests avoided. ${summary}.` : 'Hit rate, requests avoided'}
            onPress={() => router.push('/(root)/cache-insights')}
            rightElement={<FontAwesomeIcon icon={faChevronRight} size={12} color={hex.textTertiary} />}
            accessibilityLabel="Open cache insights"
          />
          <SettingsRow
            icon={<FontAwesomeIcon icon={faHeartPulse} color={ACCENT.primary} size={18} />}
            title="Reset source health"
            subtitle="Close circuit breakers and clear request budgets"
            onPress={handleResetSourceHealth}
            accessibilityLabel="Reset source health"
          />
        </View>
        {header('Sources')}
        <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
          <SourceStatusList />
        </View>
        {header('Background Server')}
        <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
          <LocalServerStatusBlock />
        </View>
      </ScrollView>
    </View>
  );
}
