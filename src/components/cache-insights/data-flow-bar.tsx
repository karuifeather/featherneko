import React from 'react';
import { View, Text } from 'react-native';
import type { CacheInsightsViewModel } from '@/cache/metrics';
import { formatNumber } from '@/components/cache-insights/format';

/** Stacked bar + legend of where reads were served from (memory, disk, entity, network, miss). */
export function DataFlowBar({
  vm,
  hex,
}: {
  vm: CacheInsightsViewModel;
  hex: { border: string; text: string; textSecondary: string; textTertiary: string };
}) {
  const total = vm.memoryHits + vm.persistentHits + vm.entityHits + vm.networkFetches + vm.cacheMisses;
  if (total === 0) return null;

  const segments = [
    { value: vm.memoryHits, color: '#4a7c7c', label: 'Memory' },
    { value: vm.persistentHits, color: '#5a9a9a', label: 'Disk' },
    { value: vm.entityHits, color: '#6ab8b8', label: 'Entity' },
    { value: vm.networkFetches, color: '#71717a', label: 'Network' },
    { value: vm.cacheMisses, color: hex.textTertiary, label: 'Miss' },
  ].filter((s) => s.value > 0);

  return (
    <View>
      <View style={{ flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: hex.border }}>
        {segments.map((s, i) => (
          <View
            key={i}
            style={{
              flex: s.value / total,
              backgroundColor: s.color,
            }}
          />
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 8 }}>
        {segments.map((s, i) => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: s.color }} />
            <Text style={{ fontSize: 11, color: hex.textSecondary }}>{s.label}</Text>
            <Text style={{ fontSize: 11, fontWeight: '600', color: hex.text }}>{formatNumber(s.value)}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
