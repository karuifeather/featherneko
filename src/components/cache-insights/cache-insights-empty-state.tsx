import React from 'react';
import { View, Text } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChartLine } from '@fortawesome/free-solid-svg-icons';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { TYPOGRAPHY, RADIUS, SPACING } from '@/constants/designTokens';

/** Shown before any cache metric has been recorded. */
export function CacheInsightsEmptyState() {
  const { hex } = useThemeColors();
  return (
    <View
      style={{
        backgroundColor: hex.elevated,
        borderRadius: RADIUS.xl,
        padding: SPACING.xxl,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: hex.border,
      }}
    >
      <View
        style={{
          width: 72,
          height: 72,
          borderRadius: 36,
          backgroundColor: 'rgba(74, 124, 124, 0.18)',
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: SPACING.lg,
        }}
      >
        <FontAwesomeIcon icon={faChartLine} size={32} color={ACCENT.primary} />
      </View>
      <Text style={{ fontSize: TYPOGRAPHY.screenTitle.fontSize, fontWeight: '700', color: hex.text }}>
        No metrics yet
      </Text>
      <Text
        style={{
          fontSize: TYPOGRAPHY.body.fontSize,
          color: hex.textSecondary,
          textAlign: 'center',
          marginTop: SPACING.sm,
          lineHeight: 22,
          maxWidth: 280,
        }}
      >
        Browse anime, open details, and stream episodes. Cache metrics will appear here as you use the app.
      </Text>
    </View>
  );
}
