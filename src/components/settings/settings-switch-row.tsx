import React from 'react';
import { Switch, View } from 'react-native';
import { SettingsRow } from '@/components/ui/settings-row';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';

export interface SettingsSwitchRowProps {
  title: string;
  subtitle: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  /** Last row in its card: no bottom divider. */
  last?: boolean;
}

/** A SettingsRow with a Switch on the right; the switch's accessibility label is the title. */
export function SettingsSwitchRow({ title, subtitle, value, onValueChange, last }: SettingsSwitchRowProps) {
  const { hex } = useThemeColors();
  return (
    <View style={last ? undefined : { borderBottomWidth: 1, borderBottomColor: hex.border }}>
      <SettingsRow
        title={title}
        subtitle={subtitle}
        rightElement={
          <Switch
            value={value}
            onValueChange={onValueChange}
            trackColor={{ false: hex.elevated, true: ACCENT.primary }}
            accessibilityLabel={title}
          />
        }
      />
    </View>
  );
}
