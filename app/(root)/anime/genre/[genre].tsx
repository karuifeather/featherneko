import { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChevronLeft } from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';

import { anilistGraphql } from '@/cache/anilistGraphql';
import { cachedQuery } from '@/cache/query';
import { genrePageKey } from '@/cache/utils/discoveryKeys';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import ErrorMessage from '@/components/error-message';
import { useThemeColors } from '@/hooks/useThemeColors';
import { formatScore10 } from '@/utils/animeUi';
import { ACCENT } from '@/constants/colors';
import { TYPOGRAPHY, RADIUS, SPACING } from '@/constants/designTokens';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';
import { gridCellStyle, gridColumns, useLayoutBreakpoint } from '@/hooks/useLayoutBreakpoint';

type SortOption =
  | 'POPULARITY_DESC'
  | 'TRENDING_DESC'
  | 'SCORE_DESC'
  | 'TITLE_ROMAJI'
  | 'START_DATE_DESC'
  | 'FAVOURITES_DESC';
type StatusFilter = 'ALL' | 'RELEASING' | 'FINISHED' | 'NOT_YET_RELEASED';
type FormatFilter = 'ALL' | 'TV' | 'TV_SHORT' | 'MOVIE' | 'OVA' | 'ONA';

/** Tokenized accent tint for selected chips (ACCENT.primary #4a7c7c @ ~0.2 alpha). */
const ACCENT_PILL_TINT = 'rgba(74,124,124,0.2)';

const SORT_LABELS: Record<SortOption, string> = {
  POPULARITY_DESC: 'Popular',
  TRENDING_DESC: 'Trending',
  SCORE_DESC: 'Score',
  TITLE_ROMAJI: 'A–Z',
  START_DATE_DESC: 'Newest',
  FAVOURITES_DESC: 'Favorites',
};

const STATUS_LABELS: Record<StatusFilter, string> = {
  ALL: 'All',
  RELEASING: 'Airing',
  FINISHED: 'Completed',
  NOT_YET_RELEASED: 'Upcoming',
};

const FORMAT_LABELS: Record<FormatFilter, string> = {
  ALL: 'All',
  TV: 'TV',
  TV_SHORT: 'TV Short',
  MOVIE: 'Movie',
  OVA: 'OVA',
  ONA: 'ONA',
};

const GENRE_QUERY = `
  query ($genre: String, $page: Int, $perPage: Int, $sort: [MediaSort], $status: MediaStatus, $format: MediaFormat) {
    Page(page: $page, perPage: $perPage) {
      media(
        genre: $genre
        type: ANIME
        sort: $sort
        status: $status
        format: $format
        isAdult: false
      ) {
        id
        idMal
        title { romaji english }
        coverImage { large }
        averageScore
        episodes
      }
      pageInfo {
        currentPage
        hasNextPage
      }
    }
  }
`;

interface MediaItem {
  id: number;
  idMal: number;
  title: { romaji: string | null; english: string | null };
  coverImage: { large: string };
  averageScore?: number | null;
  episodes?: number | null;
}

export default function GenreScreen() {
  const { genre } = useLocalSearchParams<{ genre: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { bg, text, textSecondary, hex } = useThemeColors();
  const dt = useDisplayTitle();
  const bp = useLayoutBreakpoint();
  // 2 on phones; wide screens fit ~200dp cells.
  const columns = gridColumns(bp, 2, 200);

  const decodedGenre = genre ? decodeURIComponent(String(genre)) : '';
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(true);
  const [sort, setSort] = useState<SortOption>('POPULARITY_DESC');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('ALL');

  const buildCacheKey = useCallback(
    (pageNum: number) => genrePageKey(decodedGenre, sort, statusFilter, formatFilter, pageNum),
    [decodedGenre, sort, statusFilter, formatFilter]
  );

  // Bumped on every filter change so responses of an outdated (genre, sort, filters) are ignored.
  const generationRef = useRef(0);

  type GenrePayload = { media: MediaItem[]; pageInfo: { hasNextPage: boolean } };

  const fetchPage = useCallback(
    async (pageNum: number, append: boolean) => {
      if (!decodedGenre) return;
      const cacheKey = buildCacheKey(pageNum);
      const generation = generationRef.current;

      try {
        if (pageNum === 1) setLoading(true);
        else setLoadingMore(true);
        setError(null);

        // Every page (including 2+) is cache-first (SWR) and goes through the AniList wrapper.
        const payload = await cachedQuery<GenrePayload>(
          'ANILIST_GENRE_PAGE',
          cacheKey,
          async () => {
            const variables: Record<string, unknown> = {
              genre: decodedGenre,
              page: pageNum,
              perPage: 20,
              sort: [sort],
            };
            if (statusFilter !== 'ALL') variables.status = statusFilter;
            if (formatFilter !== 'ALL') variables.format = formatFilter;

            const res = await anilistGraphql<{
              data?: {
                Page?: {
                  media?: MediaItem[];
                  pageInfo?: { currentPage: number; hasNextPage: boolean };
                };
              };
            }>(GENRE_QUERY, variables, 'ANILIST_GENRE_PAGE');

            return {
              media: res.data?.Page?.media ?? [],
              pageInfo: { hasNextPage: res.data?.Page?.pageInfo?.hasNextPage ?? false },
            };
          },
          null,
          { validate: (p) => Array.isArray(p?.media) }
        );
        if (generation !== generationRef.current) return;
        if (!payload) throw new Error('empty');

        setItems((prev) => (append ? [...prev, ...payload.media] : payload.media));
        setHasNextPage(payload.pageInfo?.hasNextPage ?? false);
      } catch (err) {
        if (generation !== generationRef.current) return;
        if (__DEV__) console.error('Genre fetch error:', err);
        setError('Failed to load. Check your connection and try again.');
        if (!append) setItems([]);
      } finally {
        if (generation === generationRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [decodedGenre, sort, statusFilter, formatFilter, buildCacheKey]
  );

  useEffect(() => {
    generationRef.current++;
    setLoadingMore(false);
    if (decodedGenre) {
      setPage(1);
      fetchPage(1, false);
    }
  }, [decodedGenre, sort, statusFilter, formatFilter]);

  const loadMore = () => {
    if (!hasNextPage || loadingMore || loading) return;
    const nextPage = page + 1;
    setPage(nextPage);
    fetchPage(nextPage, true);
  };

  const displayTitle = decodedGenre || 'Genre';

  return (
    <View style={[{ flex: 1, backgroundColor: hex.bg }]}>
      {/* Header */}
      <View
        style={{
          paddingTop: insets.top + 8,
          paddingBottom: 12,
          paddingHorizontal: SPACING.base,
          flexDirection: 'row',
          alignItems: 'center',
          borderBottomWidth: 1,
          borderBottomColor: hex.border,
          backgroundColor: hex.surface,
        }}
      >
        <TouchableOpacity
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            router.back();
          }}
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: hex.elevated,
            alignItems: 'center',
            justifyContent: 'center',
            marginRight: 12,
          }}
          hitSlop={8}
          accessibilityLabel="Go back"
          accessibilityRole="button"
        >
          <FontAwesomeIcon icon={faChevronLeft} size={18} color={hex.text} />
        </TouchableOpacity>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            style={{
              fontSize: TYPOGRAPHY.caption.fontSize,
              fontWeight: '600',
              color: hex.textTertiary,
              textTransform: 'uppercase',
              letterSpacing: 0.6,
            }}
          >
            Genre
          </Text>
          <Text
            style={{
              fontSize: TYPOGRAPHY.screenTitle.fontSize,
              fontWeight: '700',
              color: hex.text,
            }}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {displayTitle}
          </Text>
        </View>
      </View>

      {/* Sort & Filter rail — compact, label on one line, chips horizontal */}
      {decodedGenre && (
        <View
          style={{
            paddingHorizontal: SPACING.base,
            paddingVertical: SPACING.xs + 2,
            borderBottomWidth: 1,
            borderBottomColor: hex.border,
            backgroundColor: hex.surface,
            gap: 6,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 28 }}>
            <Text style={{ fontSize: 11, fontWeight: '600', color: hex.textTertiary, textTransform: 'uppercase', letterSpacing: 0.5, width: 48, flexShrink: 0 }}>
              Sort
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 4, flexGrow: 1 }}
            >
              {(Object.keys(SORT_LABELS) as SortOption[]).map((opt) => (
                <TouchableOpacity
                  key={opt}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    setSort(opt);
                  }}
                  hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    minHeight: 32,
                    justifyContent: 'center',
                    borderRadius: RADIUS.sm,
                    backgroundColor: sort === opt ? ACCENT_PILL_TINT : hex.elevated,
                    borderWidth: 1,
                    borderColor: sort === opt ? ACCENT.primary : 'transparent',
                  }}
                  accessibilityLabel={`Sort by ${SORT_LABELS[opt]}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: sort === opt }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '600',
                      color: sort === opt ? ACCENT.primary : hex.textTertiary,
                    }}
                  >
                    {SORT_LABELS[opt]}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 28 }}>
            <Text style={{ fontSize: 11, fontWeight: '600', color: hex.textTertiary, textTransform: 'uppercase', letterSpacing: 0.5, width: 48, flexShrink: 0 }}>
              Status
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 4 }}
            >
              {(Object.keys(STATUS_LABELS) as StatusFilter[]).map((opt) => (
                <TouchableOpacity
                  key={opt}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    setStatusFilter(opt);
                  }}
                  hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    minHeight: 32,
                    justifyContent: 'center',
                    borderRadius: RADIUS.sm,
                    backgroundColor: statusFilter === opt ? ACCENT_PILL_TINT : hex.elevated,
                    borderWidth: 1,
                    borderColor: statusFilter === opt ? ACCENT.primary : 'transparent',
                  }}
                  accessibilityLabel={`Filter: ${STATUS_LABELS[opt]}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: statusFilter === opt }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '600',
                      color: statusFilter === opt ? ACCENT.primary : hex.textTertiary,
                    }}
                  >
                    {STATUS_LABELS[opt]}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 28 }}>
            <Text style={{ fontSize: 11, fontWeight: '600', color: hex.textTertiary, textTransform: 'uppercase', letterSpacing: 0.5, width: 48, flexShrink: 0 }}>
              Format
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 4 }}
            >
              {(Object.keys(FORMAT_LABELS) as FormatFilter[]).map((opt) => (
                <TouchableOpacity
                  key={opt}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    setFormatFilter(opt);
                  }}
                  hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    minHeight: 32,
                    justifyContent: 'center',
                    borderRadius: RADIUS.sm,
                    backgroundColor: formatFilter === opt ? ACCENT_PILL_TINT : hex.elevated,
                    borderWidth: 1,
                    borderColor: formatFilter === opt ? ACCENT.primary : 'transparent',
                  }}
                  accessibilityLabel={`Format: ${FORMAT_LABELS[opt]}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: formatFilter === opt }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '600',
                      color: formatFilter === opt ? ACCENT.primary : hex.textTertiary,
                    }}
                  >
                    {FORMAT_LABELS[opt]}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      )}

      {/* Content */}
      {loading ? (
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 40 }}>
          <ActivityIndicator size="large" color={ACCENT.primary} />
          <Text style={{ fontSize: 15, color: hex.textSecondary, marginTop: 16 }}>
            Loading…
          </Text>
        </View>
      ) : error && items.length === 0 ? (
        <View style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
          <ErrorMessage message={error} onRetry={() => fetchPage(1, false)} />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => String(item.idMal ?? item.id)}
          key={`cols-${columns}`}
          numColumns={columns}
          columnWrapperStyle={{
            justifyContent: bp.isWide ? 'flex-start' : 'space-between',
            paddingHorizontal: SPACING.base,
            marginBottom: SPACING.base,
          }}
          contentContainerStyle={{ paddingVertical: SPACING.base, paddingBottom: 48 }}
          onEndReached={loadMore}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            loadingMore ? (
              <View style={{ paddingVertical: 20, alignItems: 'center' }}>
                <ActivityIndicator size="small" color={ACCENT.primary} />
              </View>
            ) : undefined
          }
          renderItem={({ item, index }) => {
            const title = dt(item.title, 'Untitled');
            return (
              <TouchableOpacity
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  router.push(`/(root)/anime/details/${item.idMal}`);
                }}
                activeOpacity={0.85}
                style={bp.isWide ? gridCellStyle(index, columns) : { width: '48%' }}
                accessibilityLabel={`${title}. Double tap to open.`}
                accessibilityRole="button"
              >
                <View style={{ position: 'relative' }}>
                  <ImageWithFallback
                    source={{ uri: item.coverImage?.large }}
                    style={{
                      width: '100%',
                      aspectRatio: 3 / 4,
                      borderRadius: RADIUS.poster,
                    }}
                    resizeMode="cover"
                    fadeInDuration={250}
                  />
                  {formatScore10(item.averageScore) != null && (
                    <View
                      style={{
                        position: 'absolute',
                        bottom: 6,
                        left: 6,
                        backgroundColor: 'rgba(0,0,0,0.75)',
                        paddingHorizontal: 6,
                        paddingVertical: 2,
                        borderRadius: 4,
                      }}
                    >
                      <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>
                        ★ {formatScore10(item.averageScore)}
                      </Text>
                    </View>
                  )}
                </View>
                <Text
                  style={{
                    fontSize: TYPOGRAPHY.cardTitle.fontSize,
                    fontWeight: '600',
                    color: hex.text,
                    marginTop: 8,
                  }}
                  numberOfLines={2}
                  ellipsizeMode="tail"
                >
                  {title}
                </Text>
                {item.episodes != null && (
                  <Text
                    style={{
                      fontSize: TYPOGRAPHY.caption.fontSize,
                      color: hex.textSecondary,
                      marginTop: 2,
                    }}
                  >
                    {item.episodes} eps
                  </Text>
                )}
              </TouchableOpacity>
            );
          }}
        />
      )}
    </View>
  );
}
