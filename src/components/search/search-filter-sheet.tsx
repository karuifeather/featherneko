import React, { useMemo } from 'react';
import { View, Text, TouchableOpacity, ScrollView, Modal, Pressable } from 'react-native';
import { useThemeColors } from '@/hooks/useThemeColors';
import { RADIUS } from '@/constants/designTokens';
import { ACCENT } from '@/constants/colors';
import { formatLabel, type SearchFilters } from '@/utils/animeUi';
import { SEASONS, FORMATS, STATUSES, SORT_OPTIONS, cap, type SortOption } from '@/components/search/search-model';
import { SearchSectionTitle, useSearchPillStyles } from '@/components/search/search-ui';

export interface SearchFilterSheetProps {
  visible: boolean;
  onClose: () => void;
  bottomInset: number;
  genres: string[];
  filters: SearchFilters;
  /** Toggle a filter value (tapping the active value clears it). */
  onToggleFilter: <K extends keyof SearchFilters>(k: K, v: SearchFilters[K]) => void;
  sortBy: SortOption;
  onSortChange: (s: SortOption) => void;
  /** Clear all filters and the sort. */
  onReset: () => void;
}

/** Bottom sheet with sort, genre, year, season, format and status pills. */
export function SearchFilterSheet({
  visible,
  onClose,
  bottomInset,
  genres,
  filters,
  onToggleFilter,
  sortBy,
  onSortChange,
  onReset,
}: SearchFilterSheetProps) {
  const { hex } = useThemeColors();
  const { pill, pillText } = useSearchPillStyles();

  const years = useMemo(() => {
    const y = new Date().getFullYear() + 1;
    return Array.from({ length: 30 }, (_, i) => y - i);
  }, []);

  const renderSheetGroup = (
    title: string,
    options: { key: string | number; label: string }[],
    field: keyof SearchFilters
  ) => (
    <View style={{ marginBottom: 14 }}>
      <Text style={{ color: hex.textSecondary, fontSize: 12, fontWeight: '600', marginBottom: 8, paddingHorizontal: 16 }}>
        {title}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 16 }}>
        {options.map((o) => {
          const active = filters[field] === o.key;
          return (
            <TouchableOpacity
              key={String(o.key)}
              onPress={() => onToggleFilter(field, o.key as never)}
              style={pill(active)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
            >
              <Text style={pillText(active)}>{o.label}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' }} onPress={onClose}>
        <Pressable
          style={{
            backgroundColor: hex.surface,
            borderTopLeftRadius: 16,
            borderTopRightRadius: 16,
            paddingTop: 16,
            paddingBottom: bottomInset + 16,
            maxHeight: '85%',
          }}
          onPress={() => {}}
        >
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingHorizontal: 16,
              marginBottom: 14,
            }}
          >
            <SearchSectionTitle title="Filters" />
            <TouchableOpacity onPress={onReset} hitSlop={10} accessibilityRole="button">
              <Text style={{ color: ACCENT.primary, fontSize: 13, fontWeight: '600' }}>Reset</Text>
            </TouchableOpacity>
          </View>
          <ScrollView>
            <View style={{ marginBottom: 14 }}>
              <Text style={{ color: hex.textSecondary, fontSize: 12, fontWeight: '600', marginBottom: 8, paddingHorizontal: 16 }}>
                Sort by
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 16 }}>
                {SORT_OPTIONS.map((opt) => (
                  <TouchableOpacity
                    key={opt}
                    onPress={() => onSortChange(opt)}
                    style={pill(sortBy === opt)}
                    accessibilityRole="button"
                    accessibilityLabel={`Sort by ${opt}`}
                    accessibilityState={{ selected: sortBy === opt }}
                  >
                    <Text style={pillText(sortBy === opt)}>{opt.charAt(0).toUpperCase() + opt.slice(1)}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
            {renderSheetGroup('Genre', genres.map((g) => ({ key: g, label: g })), 'genre')}
            {renderSheetGroup('Year', years.map((y) => ({ key: y, label: String(y) })), 'year')}
            {renderSheetGroup('Season', SEASONS.map((s) => ({ key: s, label: cap(s) })), 'season')}
            {renderSheetGroup('Format', FORMATS.map((f) => ({ key: f, label: formatLabel(f) ?? f })), 'format')}
            {renderSheetGroup('Status', STATUSES, 'status')}
          </ScrollView>
          <TouchableOpacity
            onPress={onClose}
            style={{
              marginHorizontal: 16,
              marginTop: 8,
              paddingVertical: 14,
              borderRadius: RADIUS.button,
              backgroundColor: ACCENT.primary,
              alignItems: 'center',
            }}
            accessibilityRole="button"
          >
            <Text style={{ color: '#fff', fontSize: 15, fontWeight: '700' }}>Show results</Text>
          </TouchableOpacity>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
