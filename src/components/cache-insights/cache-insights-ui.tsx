import React from 'react';
import { View, Text } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { TYPOGRAPHY, RADIUS, SPACING } from '@/constants/designTokens';

/** Small building blocks shared by the Cache Insights cards. */

export function StatCard({
  icon,
  label,
  value,
  sublabel,
  accent,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sublabel?: string;
  accent?: boolean;
}) {
  const { hex } = useThemeColors();
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: hex.elevated,
        borderRadius: RADIUS.lg,
        padding: SPACING.md,
        borderWidth: 1,
        borderColor: hex.border,
        minWidth: 0,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
        {icon}
        <Text style={{ fontSize: 11, fontWeight: '600', color: hex.textTertiary, textTransform: 'uppercase', letterSpacing: 0.5 }}>
          {label}
        </Text>
      </View>
      <Text
        style={{
          fontSize: 18,
          fontWeight: '700',
          color: accent ? ACCENT.primary : hex.text,
        }}
        numberOfLines={1}
      >
        {value}
      </Text>
      {sublabel && (
        <Text style={{ fontSize: 10, color: hex.textTertiary, marginTop: 2 }} numberOfLines={1}>
          {sublabel}
        </Text>
      )}
    </View>
  );
}

export function Pill({ label, accent }: { label: string; accent?: boolean }) {
  const { hex } = useThemeColors();
  return (
    <View
      style={{
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: RADIUS.pill,
        backgroundColor: accent ? 'rgba(74, 124, 124, 0.2)' : hex.surface,
        borderWidth: 1,
        borderColor: accent ? 'rgba(74, 124, 124, 0.4)' : hex.border,
      }}
    >
      <Text
        style={{
          fontSize: 12,
          fontWeight: '600',
          color: accent ? ACCENT.primary : hex.textSecondary,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

export function Card({ children }: { children: React.ReactNode }) {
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
      {children}
    </View>
  );
}

export function CardTitle({ icon, title }: { icon: IconDefinition; title: string }) {
  const { hex } = useThemeColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: SPACING.md }}>
      <FontAwesomeIcon icon={icon} size={16} color={ACCENT.primary} />
      <Text style={{ fontSize: TYPOGRAPHY.sectionTitle.fontSize, fontWeight: '600', color: hex.text }}>{title}</Text>
    </View>
  );
}

export function KeyRows({ rows, dim }: { rows: Array<[string, string]>; dim?: boolean }) {
  const { hex } = useThemeColors();
  return (
    <View style={{ gap: 4 }}>
      {rows.map(([k, v]) => (
        <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={{ fontSize: 12, color: dim ? hex.textTertiary : hex.textSecondary }} numberOfLines={1}>
            {k}
          </Text>
          <Text style={{ fontSize: 12, fontWeight: '600', color: hex.text }}>{v}</Text>
        </View>
      ))}
    </View>
  );
}
