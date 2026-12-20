import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useThemeColors } from '@/hooks/useThemeColors';
import { useSourceHealth } from '@/hooks/useSourceHealth';
import {
  formatSourceRowDetail,
  SOURCE_STATUS_LABEL,
  type SourceStatus,
} from '@/cache/source/sourceHealthView';
import { SEMANTIC } from '@/constants/colors';

const STATUS_COLOR: Record<SourceStatus, string> = {
  ok: SEMANTIC.success,
  degraded: SEMANTIC.warning,
  down: SEMANTIC.destructive,
};

/** Live ok / degraded / down list of metadata sources and the provider hosts used this session. */
export function SourceStatusList() {
  const { rows } = useSourceHealth();
  const { hex } = useThemeColors();
  // Keep "last failure N min ago" current while the screen is open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  // A failure newer than the last tick must not read as "-5s ago".
  const current = Math.max(now, ...rows.map((r) => r.lastFailure));
  return (
    <View>
      {rows.map((row, i) => (
        <View
          key={row.source}
          style={{
            paddingVertical: 10,
            paddingHorizontal: 12,
            borderTopWidth: i === 0 ? 0 : 1,
            borderTopColor: hex.border,
          }}
          accessible
          accessibilityLabel={`${row.label}: ${SOURCE_STATUS_LABEL[row.status]}. ${formatSourceRowDetail(row, current)}`}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: hex.text, flex: 1 }} numberOfLines={1}>
              {row.label}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: STATUS_COLOR[row.status] }} />
              <Text style={{ fontSize: 12, color: STATUS_COLOR[row.status] }}>{SOURCE_STATUS_LABEL[row.status]}</Text>
            </View>
          </View>
          <Text style={{ fontSize: 12, color: hex.textTertiary, marginTop: 2 }}>{formatSourceRowDetail(row, current)}</Text>
        </View>
      ))}
    </View>
  );
}
