import React, { useEffect, useRef } from 'react';
import { View, Text, ScrollView, TouchableOpacity, type ScrollViewInstance } from 'react-native';
import * as Haptics from 'expo-haptics';

import { useThemeColors } from '@/hooks/useThemeColors';
import { TYPOGRAPHY, SPACING } from '@/constants/designTokens';
import { ACCENT } from '@/constants/colors';

export interface EpisodeRangeNavProps {
  totalCount: number;
  tabs: { index: number; label: string }[];
  activeIndex: number;
  onTabPress: (index: number) => void;
}

/** Compact integrated header + range selector — section label left, chips right */
export function EpisodeRangeNav({
  totalCount,
  tabs,
  activeIndex,
  onTabPress,
}: EpisodeRangeNavProps) {
  const { hex } = useThemeColors();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const chipX = useRef<Record<number, number>>({});

  // The list remounts this nav when the range changes, so the row would restart at 0 and hide the
  // selected chip: scroll it into view once its position is known (and on later changes).
  const scrollToChip = (index: number) => {
    const x = chipX.current[index];
    if (x == null) return;
    scrollRef.current?.scrollTo({ x: Math.max(0, x - SPACING.lg), animated: false });
  };
  useEffect(() => {
    scrollToChip(activeIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex]);

  if (tabs.length === 0) return null;

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: SPACING.xs + 2,
        marginBottom: 2,
      }}
    >
      <Text
        style={{
          fontSize: TYPOGRAPHY.caption.fontSize,
          fontWeight: '600',
          color: hex.textTertiary,
          textTransform: 'uppercase',
          letterSpacing: 0.5,
          flexShrink: 0,
          marginRight: SPACING.sm,
        }}
      >
        {totalCount} Episode{totalCount !== 1 ? 's' : ''}
      </Text>
      <ScrollView
        ref={scrollRef}
        horizontal
        style={{ flex: 1 }}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 4 }}
      >
        {tabs.map(({ index, label }) => {
          const isActive = activeIndex === index;
          return (
            <TouchableOpacity
              key={index}
              onLayout={(e) => {
                chipX.current[index] = e.nativeEvent.layout.x;
                if (index === activeIndex) scrollToChip(index);
              }}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onTabPress(index);
              }}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 5,
                borderRadius: 4,
                backgroundColor: isActive ? hex.elevated : 'transparent',
                borderBottomWidth: isActive ? 2 : 0,
                borderBottomColor: ACCENT.primary,
              }}
              accessibilityLabel={`Episodes ${label}`}
              accessibilityRole="button"
              accessibilityState={{ selected: isActive }}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: '600',
                  color: isActive ? hex.text : hex.textTertiary,
                }}
              >
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}
