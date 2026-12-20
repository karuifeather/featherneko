import React from 'react';
import { Text } from 'react-native';
import { useThemeColors } from '@/hooks/useThemeColors';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';
import { ACCENT } from '@/constants/colors';

/** Pill / pill label styles shared by the sort bar, filter chips and filter sheet. */
export function useSearchPillStyles() {
  const { hex } = useThemeColors();
  const pill = (active: boolean) => ({
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: 'center' as const,
    borderRadius: RADIUS.sm,
    backgroundColor: active ? ACCENT.primary : hex.elevated,
    borderWidth: 1,
    borderColor: active ? ACCENT.primary : hex.border,
  });
  const pillText = (active: boolean) => ({
    fontSize: 13,
    fontWeight: '600' as const,
    color: active ? ACCENT.primaryForeground : hex.textSecondary,
  });
  return { pill, pillText };
}

export function SearchSectionTitle({ title }: { title: string }) {
  const { text } = useThemeColors();
  return (
    <Text
      className={text}
      style={{ fontSize: TYPOGRAPHY.sectionTitle.fontSize, fontWeight: TYPOGRAPHY.sectionTitle.fontWeight }}
    >
      {title}
    </Text>
  );
}
