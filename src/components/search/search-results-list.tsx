import React from 'react';
import { View, Text, FlatList, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { useDispatch } from 'react-redux';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faSearch } from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';
import { useThemeColors } from '@/hooks/useThemeColors';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';
import { gridCellStyle, gridColumns, useLayoutBreakpoint } from '@/hooks/useLayoutBreakpoint';
import { SmartTitle } from '@/components/smart-title';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';
import { ACCENT } from '@/constants/colors';
import { addRecentSearch } from '@/state/searchHistorySlice';
import { formatLabel } from '@/utils/animeUi';
import type { SearchResultItem, SearchSuggestion } from '@/components/search/search-model';

export interface SearchResultsListProps {
  results: SearchResultItem[];
  keyword: string;
  suggestion: SearchSuggestion | null;
  bottomPadding: number;
  /** Search for the "Did you mean" title. */
  onSearch: (q: string) => void;
}

/** Result count, typo hint and the result rows; an empty state when nothing matched. */
export function SearchResultsList({ results, keyword, suggestion, bottomPadding, onSearch }: SearchResultsListProps) {
  const router = useRouter();
  const dispatch = useDispatch();
  const { text, textSecondary, hex } = useThemeColors();
  // One row per line on phones; wide screens lay rows out in ~380dp columns.
  const columns = gridColumns(useLayoutBreakpoint(), 1, 380);
  const dt = useDisplayTitle();

  return (
    <FlatList
      data={results}
      keyboardShouldPersistTaps="handled"
      keyExtractor={(item) => `search-${item.mal_id}`}
      key={`cols-${columns}`}
      numColumns={columns}
      columnWrapperStyle={columns > 1 ? { justifyContent: 'flex-start' } : undefined}
      contentContainerStyle={{ padding: 16, paddingBottom: bottomPadding, flexGrow: 1 }}
      ListHeaderComponent={
        results.length > 0 ? (
          <View style={{ marginBottom: 16 }}>
            {suggestion?.applied && (
              <Text style={{ fontSize: 14, color: hex.textSecondary, marginBottom: 8 }}>
                No matches for &quot;{keyword}&quot;. Showing results for{' '}
                <Text style={{ color: ACCENT.primary, fontWeight: '600' }}>{suggestion.title}</Text>
              </Text>
            )}
            {suggestion && !suggestion.applied && (
              <TouchableOpacity
                onPress={() => onSearch(suggestion.title)}
                accessibilityRole="button"
                accessibilityLabel={`Did you mean ${suggestion.title}? Search for it`}
                style={{ marginBottom: 8 }}
              >
                <Text style={{ fontSize: 14, color: hex.textSecondary }}>
                  Did you mean{' '}
                  <Text style={{ color: ACCENT.primary, fontWeight: '600' }}>{suggestion.title}</Text>?
                </Text>
              </TouchableOpacity>
            )}
            <Text className={textSecondary} style={{ fontSize: 13 }}>
              {results.length} result{results.length !== 1 ? 's' : ''}
              {keyword ? ` for "${suggestion?.applied ? suggestion.title : keyword}"` : ''}
            </Text>
          </View>
        ) : undefined
      }
      ListEmptyComponent={
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 48 }}>
          <View
            style={{
              width: 72,
              height: 72,
              borderRadius: 36,
              backgroundColor: hex.elevated,
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 20,
            }}
          >
            <FontAwesomeIcon icon={faSearch} size={32} color={hex.textTertiary} />
          </View>
          <Text style={{ fontSize: TYPOGRAPHY.screenTitle.fontSize, fontWeight: '600', color: hex.text }}>
            No results found
          </Text>
          <Text style={{ fontSize: 14, color: hex.textSecondary, marginTop: 8, textAlign: 'center' }}>
            Try a different search term or remove some filters.
          </Text>
        </View>
      }
      renderItem={({ item, index }) => {
        const meta = [
          item.year ? String(item.year) : null,
          formatLabel(item.format),
          item.episodes ? `${item.episodes} ep` : null,
        ]
          .filter(Boolean)
          .join(' · ');
        return (
          <TouchableOpacity
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              if (keyword) dispatch(addRecentSearch(keyword));
              router.push(`/(root)/anime/details/${item.mal_id}`);
            }}
            activeOpacity={0.85}
            style={{
              flexDirection: 'row',
              padding: 10,
              backgroundColor: hex.surface,
              borderRadius: RADIUS.card,
              marginBottom: 8,
              overflow: 'hidden',
              ...(columns > 1 ? gridCellStyle(index, columns) : null),
            }}
            accessibilityLabel={`${dt(item)}. Double tap to open.`}
            accessibilityRole="button"
          >
            <View style={{ position: 'relative' }}>
              <ImageWithFallback
                source={{ uri: item.image }}
                style={{ width: 80, height: 114, borderRadius: RADIUS.poster }}
                resizeMode="cover"
                fadeInDuration={250}
              />
              {item.score != null && (
                <View
                  style={{
                    position: 'absolute',
                    bottom: 3,
                    left: 3,
                    backgroundColor: 'rgba(0,0,0,0.8)',
                    borderRadius: 3,
                    paddingHorizontal: 5,
                    paddingVertical: 1,
                  }}
                >
                  <Text style={{ color: '#fff', fontSize: 10, fontWeight: '700' }}>★ {item.score.toFixed(1)}</Text>
                </View>
              )}
            </View>
            <View style={{ flex: 1, marginLeft: 10, minWidth: 0, justifyContent: 'center' }}>
              <SmartTitle title={dt(item)} maxLines={2} className={`${text} font-semibold`} expandable={false} />
              {meta ? (
                <Text style={{ marginTop: 3, fontSize: 12, color: hex.textSecondary }} numberOfLines={1}>
                  {meta}
                </Text>
              ) : null}
              <Text
                className={textSecondary}
                numberOfLines={2}
                ellipsizeMode="tail"
                style={{ marginTop: 4, fontSize: 12, lineHeight: 17 }}
              >
                {item.synopsis || 'No synopsis available.'}
              </Text>
            </View>
          </TouchableOpacity>
        );
      }}
    />
  );
}
