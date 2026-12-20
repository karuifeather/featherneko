import React from 'react';
import { View, Text, TouchableOpacity, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { useDispatch } from 'react-redux';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faXmark, faClockRotateLeft } from '@fortawesome/free-solid-svg-icons';
import { useThemeColors } from '@/hooks/useThemeColors';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { RADIUS } from '@/constants/designTokens';
import { ACCENT } from '@/constants/colors';
import { removeRecentSearch, clearRecentSearches } from '@/state/searchHistorySlice';
import type { TrendingItem } from '@/components/search/search-model';
import { SearchSectionTitle } from '@/components/search/search-ui';

export interface SearchDiscoveryProps {
  recent: string[];
  trending: TrendingItem[];
  genres: string[];
  bottomPadding: number;
  /** Run a search for a recent query. */
  onSearch: (q: string) => void;
  onBrowseGenre: (genre: string) => void;
}

/** Shown before a query: recent searches, trending now and browse by genre. */
export function SearchDiscovery({ recent, trending, genres, bottomPadding, onSearch, onBrowseGenre }: SearchDiscoveryProps) {
  const router = useRouter();
  const dispatch = useDispatch();
  const { text, hex } = useThemeColors();
  const dt = useDisplayTitle();

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingTop: 12, paddingBottom: bottomPadding }}
    >
      {recent.length > 0 && (
        <View style={{ marginBottom: 24 }}>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingHorizontal: 16,
              marginBottom: 8,
            }}
          >
            <SearchSectionTitle title="Recent searches" />
            <TouchableOpacity onPress={() => dispatch(clearRecentSearches())} hitSlop={10} accessibilityRole="button">
              <Text style={{ color: ACCENT.primary, fontSize: 13, fontWeight: '600' }}>Clear</Text>
            </TouchableOpacity>
          </View>
          {recent.map((q) => (
            <TouchableOpacity
              key={q}
              onPress={() => onSearch(q)}
              style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 11 }}
              accessibilityRole="button"
              accessibilityLabel={`Search ${q}`}
            >
              <FontAwesomeIcon icon={faClockRotateLeft} size={14} color={hex.textTertiary} />
              <Text className={text} style={{ flex: 1, marginLeft: 12, fontSize: 15 }} numberOfLines={1}>
                {q}
              </Text>
              <TouchableOpacity
                onPress={() => dispatch(removeRecentSearch(q))}
                hitSlop={12}
                accessibilityLabel={`Remove ${q} from recent searches`}
                accessibilityRole="button"
              >
                <FontAwesomeIcon icon={faXmark} size={14} color={hex.textTertiary} />
              </TouchableOpacity>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {trending.length > 0 && (
        <View style={{ marginBottom: 24 }}>
          <View style={{ paddingHorizontal: 16, marginBottom: 10 }}>
            <SearchSectionTitle title="Trending now" />
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 12, paddingHorizontal: 16 }}
          >
            {trending.map((t) => (
              <TouchableOpacity
                key={t.mal_id}
                onPress={() => router.push(`/(root)/anime/details/${t.mal_id}`)}
                activeOpacity={0.9}
                style={{ width: 104 }}
                accessibilityRole="button"
                accessibilityLabel={`${dt(t)}. Double tap to open.`}
              >
                <ImageWithFallback
                  source={{ uri: t.image }}
                  style={{ width: 104, height: 156, borderRadius: RADIUS.poster }}
                  resizeMode="cover"
                  fadeInDuration={250}
                />
                <Text className={text} numberOfLines={2} style={{ fontSize: 12, fontWeight: '600', marginTop: 6, lineHeight: 16 }}>
                  {dt(t)}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}

      <View style={{ paddingHorizontal: 16 }}>
        <SearchSectionTitle title="Browse by genre" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
          {genres.map((g) => (
            <TouchableOpacity
              key={g}
              onPress={() => onBrowseGenre(g)}
              style={{
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: RADIUS.button,
                backgroundColor: hex.elevated,
              }}
              accessibilityRole="button"
              accessibilityLabel={`Browse ${g}`}
            >
              <Text style={{ color: hex.text, fontSize: 13, fontWeight: '500' }}>{g}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
    </ScrollView>
  );
}
