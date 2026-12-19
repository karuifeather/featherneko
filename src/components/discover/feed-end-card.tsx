import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { ACCENT } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';
import { useThemeColors } from '@/hooks/useThemeColors';

interface Props {
  height: number;
  onSurprise: () => void;
  onTune: () => void;
  onResetSkips: () => void;
}

export function FeedEndCard({ height, onSurprise, onTune, onResetSkips }: Props) {
  const { bg, text, subtext } = useThemeColors();
  const Btn = ({ label, onPress, primary }: { label: string; onPress: () => void; primary?: boolean }) => (
    <TouchableOpacity
      onPress={onPress}
      accessibilityRole="button"
      style={{
        marginTop: 12,
        paddingVertical: 12,
        paddingHorizontal: 22,
        borderRadius: RADIUS.pill,
        backgroundColor: primary ? ACCENT.primary : 'transparent',
        borderWidth: primary ? 0 : 1,
        borderColor: '#2d2f33',
        minWidth: 200,
        alignItems: 'center',
      }}
    >
      <Text style={{ color: primary ? '#fff' : ACCENT.primary, fontWeight: '700' }}>{label}</Text>
    </TouchableOpacity>
  );
  return (
    <View className={bg} style={{ height, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
      <Text className={`${text} text-2xl font-bold text-center`}>You've seen everything here</Text>
      <Text className={`${subtext} text-center mt-2`}>Shake things up or widen your taste.</Text>
      <Btn primary label="Surprise me" onPress={onSurprise} />
      <Btn label="Pick more genres" onPress={onTune} />
      <Btn label="Reset skips" onPress={onResetSkips} />
    </View>
  );
}
