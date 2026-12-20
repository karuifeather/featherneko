import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChevronLeft } from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';
import { anilistGraphql } from '@/cache/anilistGraphql';
import { cachedQuery } from '@/cache/query';
import { listPageKey } from '@/cache/utils/discoveryKeys';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { Skeleton } from '@/components/ui/skeleton';
import { TYPOGRAPHY, RADIUS, SPACING } from '@/constants/designTokens';
import { ACCENT } from '@/constants/colors';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';
import { gridCellStyle, gridColumns, useLayoutBreakpoint } from '@/hooks/useLayoutBreakpoint';

type ListPagePayload = { media: any[]; hasNextPage: boolean };

const InfiniteScrollAnime = ({
  query,
  vars,
  title,
}: {
  query: string;
  vars?: any;
  title: string;
}) => {
  const [animeList, setAnimeList] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(true);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { hex } = useThemeColors();
  const dt = useDisplayTitle();
  const bp = useLayoutBreakpoint();
  // 3 on phones; wide screens fit ~150dp cells (left-aligned so a short last row doesn't spread).
  const columns = gridColumns(bp, 3, 150);

  const fetchAnime = async (pageNumber: number) => {
    setLoading(true);

    const variables = {
      ...(typeof vars === 'object' ? vars : null),
      page: pageNumber,
      perPage: 12,
    };

    try {
      // Cache-first per (query, vars, page); network goes through the AniList source wrapper.
      const result = await cachedQuery<ListPagePayload>(
        'ANILIST_LIST_PAGE',
        listPageKey(query, vars, pageNumber),
        async () => {
          const res = await anilistGraphql<any>(query, variables, 'ANILIST_LIST_PAGE');
          return {
            media: res?.data?.Page?.media ?? [],
            hasNextPage: !!res?.data?.Page?.pageInfo?.hasNextPage,
          };
        },
        null,
        { validate: (p) => Array.isArray(p?.media) }
      );
      if (!result) return;

      setAnimeList((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...result.media.filter((m: any) => !seen.has(m.id))];
      });
      setHasNextPage(result.hasNextPage);
    } catch (error) {
      if (__DEV__) console.error('Error fetching anime list:', error);
    } finally {
      setLoading(false);
    }
  };

  const loadMoreAnime = () => {
    if (hasNextPage && !loading) {
      setPage((prevPage) => prevPage + 1);
    }
  };

  useEffect(() => {
    fetchAnime(page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const renderAnimeItem = ({ item, index }: { item: any; index: number }) => {
    const animeTitle = dt(item.title, 'Unknown Title');
    return (
      <TouchableOpacity
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          router.push(`/(root)/anime/details/${item.idMal}`);
        }}
        activeOpacity={0.85}
        style={[{ width: '30%', marginBottom: 16 }, bp.isWide && gridCellStyle(index, columns)]}
        accessibilityLabel={`${animeTitle}. Double tap to open.`}
        accessibilityRole="button"
      >
        <ImageWithFallback
          source={{ uri: item.coverImage?.large ?? '' }}
          style={{
            width: '100%',
            aspectRatio: 3 / 4,
            borderRadius: RADIUS.poster,
          }}
          resizeMode="cover"
          fadeInDuration={250}
        />
        <Text
          style={{
            fontSize: TYPOGRAPHY.cardTitle.fontSize - 1,
            fontWeight: '600',
            color: hex.text,
            marginTop: 6,
          }}
          numberOfLines={2}
          ellipsizeMode="tail"
        >
          {animeTitle}
        </Text>
      </TouchableOpacity>
    );
  };

  return (
    <View style={[{ flex: 1, backgroundColor: hex.bg }]}>
      {/* Header — status bar clearance + back + title */}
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
              fontSize: TYPOGRAPHY.screenTitle.fontSize,
              fontWeight: '700',
              color: hex.text,
            }}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {title}
          </Text>
        </View>
      </View>

      {/* Content */}
      <View style={{ flex: 1, paddingHorizontal: SPACING.base }}>
        {loading && page === 1 ? (
          <View
            style={{
              paddingTop: 16,
              flexDirection: 'row',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
            }}
          >
            {Array.from({ length: 12 }).map((_, i) => (
              <View key={`skeleton-${i}`} style={{ width: '30%', marginBottom: 16 }}>
                <View style={{ width: '100%', aspectRatio: 3 / 4 }}>
                  <Skeleton width="100%" height="100%" borderRadius={RADIUS.poster} />
                </View>
                <Skeleton width="80%" height={12} borderRadius={4} style={{ marginTop: 6 }} />
              </View>
            ))}
          </View>
        ) : !loading && animeList.length === 0 ? (
          <View
            style={{
              flex: 1,
              justifyContent: 'center',
              alignItems: 'center',
              paddingHorizontal: 40,
            }}
          >
            <Text
              style={{
                fontSize: TYPOGRAPHY.body.fontSize,
                color: hex.textSecondary,
                textAlign: 'center',
              }}
            >
              Nothing to show here yet.
            </Text>
          </View>
        ) : (
          <FlatList
            data={animeList}
            renderItem={renderAnimeItem}
            keyExtractor={(item) => `shelf-${item.idMal}-${item.id}`}
            key={`cols-${columns}`}
            numColumns={columns}
            columnWrapperStyle={{
              justifyContent: bp.isWide ? 'flex-start' : 'space-between',
            }}
            contentContainerStyle={{
              paddingTop: 16,
              paddingBottom: insets.bottom + 80,
            }}
            onEndReached={loadMoreAnime}
            onEndReachedThreshold={0.5}
            ListFooterComponent={
              loading ? (
                <View style={{ paddingVertical: 20, alignItems: 'center' }}>
                  <ActivityIndicator size="small" color={ACCENT.primary} />
                </View>
              ) : undefined
            }
          />
        )}
      </View>
    </View>
  );
};

export default InfiniteScrollAnime;
