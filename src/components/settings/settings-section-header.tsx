import React from 'react';
import { Text } from 'react-native';
import { useThemeColors } from '@/hooks/useThemeColors';
import { TYPOGRAPHY } from '@/constants/designTokens';

/** Uppercase caption above each Settings card. `first` drops the top margin. */
export function SectionHeader({ label, first }: { label: string; first?: boolean }) {
  const { hex } = useThemeColors();
  return (
    <Text
      style={{
        fontSize: TYPOGRAPHY.caption.fontSize,
        fontWeight: '600',
        color: hex.textTertiary,
        textTransform: 'uppercase',
        letterSpacing: 0.8,
        marginBottom: 10,
        marginTop: first ? 0 : 20,
      }}
    >
      {label}
    </Text>
  );
}
