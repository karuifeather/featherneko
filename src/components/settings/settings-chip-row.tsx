import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';

export interface SettingsChipRowProps<T extends string | number> {
  title: string;
  subtitle?: string | null;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** Last row in its card: no bottom divider. */
  last?: boolean;
}

/** A titled row of equal-width choice chips; the selected chip is filled with the accent. */
export function SettingsChipRow<T extends string | number>({
  title,
  subtitle,
  options,
  value,
  onChange,
  last,
}: SettingsChipRowProps<T>) {
  const { hex } = useThemeColors();
  return (
    <View style={{ paddingVertical: 12, ...(last ? {} : { borderBottomWidth: 1, borderBottomColor: hex.border }) }}>
      <Text style={{ fontSize: TYPOGRAPHY.cardTitle.fontSize, fontWeight: '600', color: hex.text }}>{title}</Text>
      {subtitle ? <Text style={{ fontSize: 12, color: hex.textSecondary, marginTop: 2 }}>{subtitle}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
        {options.map((o) => {
          const active = o.id === value;
          return (
            <TouchableOpacity
              key={String(o.id)}
              onPress={() => onChange(o.id)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${title}: ${o.label}`}
              style={{
                flex: 1,
                paddingVertical: 10,
                borderRadius: RADIUS.button,
                alignItems: 'center',
                backgroundColor: active ? ACCENT.primary : hex.elevated,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '600', color: active ? ACCENT.primaryForeground : hex.textSecondary }}>
                {o.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}
