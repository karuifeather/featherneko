import React from 'react';
import { View, Text, TouchableOpacity, Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import type { TimeWindowChoice } from '@/cache/metrics';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { RADIUS, SPACING } from '@/constants/designTokens';

const WINDOWS = ['session', 'lifetime', 'baseline'] as const;

/** Session / Lifetime / Baseline segmented control. */
export function TimeWindowTabs({
  value,
  onChange,
}: {
  value: TimeWindowChoice;
  onChange: (w: TimeWindowChoice) => void;
}) {
  const { hex } = useThemeColors();
  return (
    <View
      style={{
        flexDirection: 'row',
        backgroundColor: hex.elevated,
        borderRadius: RADIUS.pill,
        padding: 4,
        marginBottom: SPACING.xl,
        borderWidth: 1,
        borderColor: hex.border,
      }}
    >
      {WINDOWS.map((w) => (
        <TouchableOpacity
          key={w}
          onPress={() => {
            if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onChange(w);
          }}
          activeOpacity={0.8}
          style={{
            flex: 1,
            paddingVertical: 10,
            borderRadius: RADIUS.pill,
            alignItems: 'center',
            backgroundColor: value === w ? ACCENT.primary : 'transparent',
          }}
        >
          <Text
            style={{
              fontSize: 13,
              fontWeight: '600',
              color: value === w ? ACCENT.primaryForeground : hex.textSecondary,
            }}
          >
            {w === 'session' ? 'Session' : w === 'lifetime' ? 'Lifetime' : 'Baseline'}
          </Text>
          <Text
            style={{
              fontSize: 10,
              color: value === w ? 'rgba(240,249,255,0.8)' : hex.textTertiary,
              marginTop: 1,
            }}
          >
            {w === 'session' ? 'Since launch' : w === 'lifetime' ? 'All time' : 'Since reset'}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}
