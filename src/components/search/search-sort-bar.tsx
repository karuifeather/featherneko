import React from 'react';
import { View, Text, TouchableOpacity, ScrollView } from 'react-native';
import { useThemeColors } from '@/hooks/useThemeColors';
import { SORT_OPTIONS, type SortOption } from '@/components/search/search-model';
import { useSearchPillStyles } from '@/components/search/search-ui';

/** "Sort" row of pills above the results. */
export function SearchSortBar({ sortBy, onChange }: { sortBy: SortOption; onChange: (s: SortOption) => void }) {
  const { hex } = useThemeColors();
  const { pill, pillText } = useSearchPillStyles();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8 }}>
      <Text
        style={{
          fontSize: 11,
          fontWeight: '600',
          color: hex.textTertiary,
          textTransform: 'uppercase',
          letterSpacing: 0.5,
          marginRight: 8,
        }}
      >
        Sort
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4 }}>
        {SORT_OPTIONS.map((opt) => (
          <TouchableOpacity
            key={opt}
            onPress={() => onChange(opt)}
            hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
            style={pill(sortBy === opt)}
            accessibilityLabel={`Sort by ${opt}`}
            accessibilityRole="button"
            accessibilityState={{ selected: sortBy === opt }}
          >
            <Text style={pillText(sortBy === opt)}>{opt.charAt(0).toUpperCase() + opt.slice(1)}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
    </View>
  );
}
