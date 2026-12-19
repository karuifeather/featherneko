import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';

type GenreTagProps = {
  label: string;
};

export function GenreTag({ label }: GenreTagProps) {
  const router = useRouter();

  const handlePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    router.push(`/(root)/anime/genre/${encodeURIComponent(label)}`);
  };

  return (
    <TouchableOpacity
      onPress={handlePress}
      activeOpacity={0.8}
      style={{
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: RADIUS.pill,
        backgroundColor: 'rgba(10,10,11,0.58)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.28)',
      }}
      accessibilityLabel={`Browse ${label} anime`}
      accessibilityRole="button"
    >
      <Text
        style={{
          fontSize: TYPOGRAPHY.pillLabel.fontSize,
          fontWeight: '600',
          color: '#f4f4f5',
        }}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}
