import React, { useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { GENRES, MATURE_GENRES } from '@/constants/genres';
import { ACCENT } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';
import { useThemeColors } from '@/hooks/useThemeColors';

const MIN_PICKS = 3;

interface Props {
  mature: boolean;
  initial?: string[];
  topInset: number;
  bottomInset: number;
  onDone: (genres: string[]) => void;
  onSkip: () => void;
  /** Present when opened via Tune: closes without changing anything. */
  onCancel?: () => void;
}

/** First-open taste seed: pick at least 3 genres (Ecchi only appears when mature content is on). */
export function GenrePicker({ mature, initial = [], topInset, bottomInset, onDone, onSkip, onCancel }: Props) {
  const { bg, text, subtext, hex } = useThemeColors();
  const [picked, setPicked] = useState<string[]>(initial);
  const options = mature ? [...GENRES, ...MATURE_GENRES] : GENRES;
  const toggle = (g: string) => {
    Haptics.selectionAsync();
    setPicked((p) => (p.includes(g) ? p.filter((x) => x !== g) : [...p, g]));
  };
  const ok = picked.length >= MIN_PICKS;
  return (
    <View className={`flex-1 ${bg}`} style={{ paddingTop: topInset + 8 }}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}>
        <Text className={`${text} text-3xl font-bold`}>{onCancel ? 'Tune your feed' : 'What do you like?'}</Text>
        <Text className={`${subtext} mt-2 leading-5`}>
          {onCancel
            ? 'Your picks are boosted in the feed. Discover keeps learning from what you do.'
            : `Pick at least ${MIN_PICKS} genres to start. Discover learns from everything you do after that.`}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 20 }}>
          {options.map((g) => {
            const on = picked.includes(g);
            return (
              <TouchableOpacity
                key={g}
                onPress={() => toggle(g)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={{
                  paddingHorizontal: 16,
                  paddingVertical: 10,
                  borderRadius: RADIUS.pill,
                  borderWidth: 1,
                  borderColor: on ? ACCENT.primary : hex.border,
                  backgroundColor: on ? ACCENT.primary : 'transparent',
                }}
              >
                <Text style={{ color: on ? '#fff' : hex.text, fontWeight: '600' }}>{on ? `✓ ${g}` : g}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </ScrollView>
      <View style={{ paddingHorizontal: 20, paddingBottom: bottomInset, paddingTop: 8 }}>
        <TouchableOpacity
          disabled={!ok}
          onPress={() => onDone(picked)}
          accessibilityRole="button"
          style={{
            backgroundColor: ok ? ACCENT.primary : hex.border,
            borderRadius: RADIUS.pill,
            paddingVertical: 14,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: '#fff', fontWeight: '700', fontSize: 16 }}>
            {ok ? 'Start discovering' : `Pick ${MIN_PICKS - picked.length} more`}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={onCancel ?? onSkip}
          style={{ paddingVertical: 14, alignItems: 'center' }}
          accessibilityRole="button"
        >
          <Text className={subtext}>{onCancel ? 'Cancel' : 'Skip for now'}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}
