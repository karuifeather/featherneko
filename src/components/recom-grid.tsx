import React from 'react';
import { heroDragProps, reportListAtTop, type HeroDragHandlers } from '@/components/collapsible-hero';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  Animated,
} from 'react-native';

const AnimatedFlatList = Animated.createAnimatedComponent(FlatList);
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { postJsonWithSourceHealth } from '@/cache/fetchWithSourceHealth';
import { useCachedQuery } from '@/cache/query/useCachedQuery';
import { useSelectedAnime } from '@/context/anime-provider';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { ACCENT } from '@/constants/colors';
import { RADIUS, TYPOGRAPHY } from '@/constants/designTokens';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';

export interface MediaRecommendation {
  mediaRecommendation: {
    idMal: number;
    title: {
      english: string | null;
      romaji: string | null;
    };
    coverImage: {
      large: string;
    };
  };
}

const query = `
  query ($mal_id: Int, $recommendationsPerPage: Int) {
    Page {
      media(idMal_in: [$mal_id], isAdult: false) {
        recommendations(perPage: $recommendationsPerPage) {
          nodes {
            mediaRecommendation {
              idMal
              title {
                english
                romaji
              }
              coverImage {
                large
              }
            }
          }
        }
      }
    }
  }
`;

interface ScrollProps extends HeroDragHandlers {
  onScroll: import('react-native').ScrollViewProps['onScroll'];
  scrollEventThrottle: number;
  /** Top padding so content starts below the (overlaid) expanded hero. */
  contentInsetTop?: number;
}

const RecommendedAnimeGrid: React.FC<{ scrollProps?: ScrollProps }> = ({ scrollProps }) => {
  const { bg, text, subtext } = useThemeColors();
  const router = useRouter();
  const { selectedAnime } = useSelectedAnime();
  const dt = useDisplayTitle();
  const malId = selectedAnime?.idMal;
  // Usually seeded by the details query (see src/entities/animeDetails.ts), so 0 requests here.
  // Finished series: 30 d soft; airing: 7 d (policy ANILIST_RECOMMENDATIONS, picked via ctx).
  const ctx = React.useMemo(() => ({ animeStatus: selectedAnime?.status ?? undefined }), [selectedAnime?.status]);

  const {
    data: recs,
    isLoading: loading,
    error,
    refetch,
  } = useCachedQuery<MediaRecommendation[]>(
    'ANILIST_RECOMMENDATIONS',
    malId != null ? String(malId) : null,
    async () => {
      const response = await postJsonWithSourceHealth<{
        data?: { Page?: { media?: { recommendations?: { nodes?: MediaRecommendation[] } }[] } };
      }>(
        'https://graphql.anilist.co',
        { query, variables: { mal_id: malId, recommendationsPerPage: 30 } },
        { source: 'anilist', namespace: 'ANILIST_RECOMMENDATIONS' }
      );
      const nodes =
        response?.data?.data?.Page?.media
          ?.filter((media) => (media?.recommendations?.nodes?.length ?? 0) > 0)
          ?.flatMap((media) => media.recommendations?.nodes ?? []) ?? [];
      return nodes.filter((n) => n?.mediaRecommendation?.idMal != null);
    },
    ctx
  );
  const data = recs ?? [];
  const errorMessage =
    error && data.length === 0
      ? (error as { response?: { status?: number } })?.response?.status === 429
        ? 'Recommendations are temporarily unavailable. Please try again in a bit.'
        : 'Failed to load recommendations. Tap Retry to try again.'
      : null;

  const CARD_WIDTH = 100;
  const CARD_IMAGE_HEIGHT = 140;
  const CARD_MARGIN_BOTTOM = 12;

  const renderAnime = (item: MediaRecommendation) => {
    const rec = item?.mediaRecommendation;
    if (!rec?.idMal) return null;
    const title = dt(rec.title, 'Unknown Title');
    return (
      <TouchableOpacity
        key={rec.idMal}
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          router.push(`/(root)/anime/details/${rec.idMal}`);
        }}
        activeOpacity={0.85}
        style={{ width: CARD_WIDTH, marginBottom: CARD_MARGIN_BOTTOM }}
        accessibilityLabel={`${title}. Double tap to open.`}
        accessibilityRole="button"
      >
        <ImageWithFallback
          source={{ uri: rec.coverImage?.large ?? '' }}
          style={{
            width: CARD_WIDTH,
            height: CARD_IMAGE_HEIGHT,
            borderRadius: RADIUS.poster,
          }}
          resizeMode="cover"
          fadeInDuration={250}
        />
        <Text
          className={`${text} text-sm font-semibold mt-1.5`}
          numberOfLines={2}
          ellipsizeMode="tail"
          style={{ width: CARD_WIDTH }}
        >
          {title}
        </Text>
      </TouchableOpacity>
    );
  };

  const ListComp = FlatList;
  const swapKey = loading ? 'loading' : errorMessage ? 'error' : 'list';
  React.useEffect(() => {
    reportListAtTop(scrollProps?.onScroll);
  }, [swapKey, scrollProps?.onScroll]);

  return (
    <View className={`flex-1 px-4 py-4 ${bg}`} style={{ minHeight: 0 }}>
      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={ACCENT.primary} />
          <Text className={`${subtext} text-center`} style={{ marginTop: 8 }}>Loading…</Text>
        </View>
      ) : errorMessage ? (
        <View className="flex-1 items-center justify-center py-8 px-4">
          <Text className={`${subtext} text-center`}>{errorMessage}</Text>
          <TouchableOpacity
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              refetch(true);
            }}
            className="mt-4 px-5 rounded-full bg-primary items-center justify-center"
            style={{ minHeight: 44 }}
            accessibilityLabel="Retry loading recommendations"
            accessibilityRole="button"
          >
            <Text className="text-primary-foreground font-semibold">Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ListComp
          data={data}
          keyExtractor={(item, index) =>
            String(item?.mediaRecommendation?.idMal ?? index)
          }
          renderItem={({ item }) => renderAnime(item)}
          numColumns={3}
          columnWrapperStyle={{ justifyContent: 'space-between' }}
          contentContainerStyle={{ paddingBottom: 24, paddingTop: scrollProps?.contentInsetTop ?? 0 }}
          style={{ flex: 1 }}
          onScroll={scrollProps?.onScroll}
          {...heroDragProps(scrollProps)}
          scrollEventThrottle={scrollProps?.scrollEventThrottle ?? 16}
          ListHeaderComponent={
            <Text className={`text-lg ${text} font-bold mb-3`}>
              Recommendations
            </Text>
          }
        />
      )}
    </View>
  );
};

export default RecommendedAnimeGrid;
