import React from 'react';
import { Text, TouchableOpacity, ScrollView } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faXmark } from '@fortawesome/free-solid-svg-icons';
import { ACCENT } from '@/constants/colors';
import { formatLabel, type SearchFilters } from '@/utils/animeUi';
import { STATUSES, cap } from '@/components/search/search-model';
import { useSearchPillStyles } from '@/components/search/search-ui';

type FilterLabel = { key: keyof SearchFilters; label: string };

/** Removable chips for the active filters. Renders nothing when no filter is set. */
export function ActiveFilterChips({
  filters,
  onRemove,
}: {
  filters: SearchFilters;
  onRemove: (key: keyof SearchFilters) => void;
}) {
  const { pill, pillText } = useSearchPillStyles();

  const filterLabels: FilterLabel[] = (
    [
      filters.year ? { key: 'year', label: String(filters.year) } : null,
      filters.season ? { key: 'season', label: cap(filters.season) } : null,
      filters.format ? { key: 'format', label: formatLabel(filters.format) ?? filters.format } : null,
      filters.status
        ? { key: 'status', label: STATUSES.find((s) => s.key === filters.status)?.label ?? filters.status }
        : null,
      filters.genre ? { key: 'genre', label: filters.genre } : null,
    ] as (FilterLabel | null)[]
  ).filter(Boolean) as FilterLabel[];

  if (filterLabels.length === 0) return null;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingVertical: 8 }}
    >
      {filterLabels.map((f) => (
        <TouchableOpacity
          key={f.key}
          onPress={() => onRemove(f.key)}
          style={[pill(true), { flexDirection: 'row', alignItems: 'center', gap: 6 }]}
          accessibilityLabel={`Remove filter ${f.label}`}
          accessibilityRole="button"
        >
          <Text style={pillText(true)}>{f.label}</Text>
          <FontAwesomeIcon icon={faXmark} size={10} color={ACCENT.primary} />
        </TouchableOpacity>
      ))}
    </ScrollView>
  );
}
