import { useSelectedAnime } from '@/context/anime-provider';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { RADIUS, TYPOGRAPHY } from '@/constants/designTokens';
import { postJsonWithSourceHealth } from '@/cache/fetchWithSourceHealth';
import { useCachedQuery } from '@/cache/query/useCachedQuery';
import React from 'react';
import { heroDragProps, reportListAtTop, type HeroDragHandlers } from '@/components/collapsible-hero';
import { View, Text, FlatList, ActivityIndicator, TouchableOpacity } from 'react-native';
import { ACCENT } from '@/constants/colors';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { japaneseVoiceActor, normalizeCharacterEdges, type CharacterEdge } from '@/utils/characters';

interface ScrollProps extends HeroDragHandlers {
  onScroll: import('react-native').ScrollViewProps['onScroll'];
  scrollEventThrottle: number;
  /** Top padding so content starts below the (overlaid) expanded hero. */
  contentInsetTop?: number;
}

const CHARACTERS_QUERY = `
  query ($anilist_id: Int, $sort: [CharacterSort]) {
    Media(id: $anilist_id, type: ANIME) {
      characters(sort: $sort) {
        edges {
          node { id name { full } image { large } }
          role
          voiceActors(language: JAPANESE) { id name { full } image { large } languageV2 }
        }
      }
    }
  }
`;

const CharacterList: React.FC<{ scrollProps?: ScrollProps }> = ({ scrollProps }) => {
  const { selectedAnime } = useSelectedAnime();
  const router = useRouter();
  const { bg, text, textSecondary, hex } = useThemeColors();
  const malId = selectedAnime?.idMal;
  const anilistId = selectedAnime?.id;
  // Finished series: 90 d soft; airing: 14 d (policy ANILIST_CHARACTERS, picked via ctx).
  const ctx = React.useMemo(() => ({ animeStatus: selectedAnime?.status ?? undefined }), [selectedAnime?.status]);

  const {
    data,
    isLoading: loading,
    error,
  } = useCachedQuery<CharacterEdge[]>(
    'ANILIST_CHARACTERS',
    // v2: payload now carries ids + Japanese voice actors (older cached lists lack them).
    anilistId != null && malId != null ? `v2:${malId}` : null,
    async () => {
      const { data: res } = await postJsonWithSourceHealth(
        'https://graphql.anilist.co',
        { query: CHARACTERS_QUERY, variables: { anilist_id: anilistId, sort: ['ROLE'] } },
        { source: 'anilist', namespace: 'ANILIST_CHARACTERS' }
      );
      const body = res as { data?: { Media?: { characters?: { edges?: unknown[] } } } };
      return normalizeCharacterEdges(body?.data?.Media?.characters?.edges);
    },
    ctx,
    // An empty list is not cached (keeps a transient empty answer from sticking for months).
    { validate: (d) => Array.isArray(d) && d.length > 0 }
  );
  const characters = data ?? [];
  const errorMessage = error
    ? (error as { response?: { status?: number } })?.response?.status === 429
      ? 'Characters are temporarily unavailable. Please try again in a bit.'
      : 'Failed to load characters. Pull to refresh or try again later.'
    : null;

  const renderCharacter = ({ item }: { item: CharacterEdge }) => {
    const va = japaneseVoiceActor(item);
    return (
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          router.push(`/(root)/anime/character/${item.node.id}`);
        }}
        accessibilityRole="button"
        accessibilityLabel={`${item.node.name.full}, ${item.role}${va ? `, voiced by ${va.name.full}` : ''}. Double tap for details.`}
        style={{
          backgroundColor: hex.surface,
          borderRadius: RADIUS.card,
          overflow: 'hidden',
          marginBottom: 16,
          width: '48%',
        }}
      >
        <ImageWithFallback
          source={{ uri: item.node.image?.large ?? '' }}
          style={{ width: '100%', height: 160 }}
          resizeMode="cover"
          fadeInDuration={250}
        />
        <View style={{ padding: 10 }}>
          <Text
            style={{ fontSize: TYPOGRAPHY.cardTitle.fontSize, fontWeight: '600', color: hex.text, textAlign: 'center' }}
            numberOfLines={1}
          >
            {item.node.name.full}
          </Text>
          <Text style={{ fontSize: 12, color: hex.textSecondary, textAlign: 'center', marginTop: 4 }}>
            {item.role}
          </Text>
          {va ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 }}>
              <ImageWithFallback
                source={{ uri: va.image?.large ?? '' }}
                style={{ width: 28, height: 28, borderRadius: 14 }}
                resizeMode="cover"
                fadeInDuration={0}
              />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: '500', color: hex.text }}>
                  {va.name.full}
                </Text>
                <Text style={{ fontSize: 10, color: hex.textSecondary }}>Japanese VA</Text>
              </View>
            </View>
          ) : null}
        </View>
      </TouchableOpacity>
    );
  };

  const swapKey = loading && (data?.length ?? 0) === 0;
  React.useEffect(() => {
    reportListAtTop(scrollProps?.onScroll);
  }, [swapKey, scrollProps?.onScroll]);

  return (
    <View className={`flex-1 ${bg} p-4`}>
      <Text className={`${text} text-xl font-bold mb-4`}>Characters</Text>
      {loading && characters.length === 0 ? (
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          <ActivityIndicator size="large" color={ACCENT.primary} />
        </View>
      ) : (
      <FlatList
        data={characters}
        renderItem={renderCharacter}
        keyExtractor={(item) => String(item.node.id)}
        numColumns={2}
        columnWrapperStyle={{ justifyContent: 'space-between' }}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: scrollProps?.contentInsetTop ?? 0 }}
        onScroll={scrollProps?.onScroll}
        {...heroDragProps(scrollProps)}
        scrollEventThrottle={scrollProps?.scrollEventThrottle ?? 16}
        ListEmptyComponent={
          errorMessage ? (
            <View className="py-6">
              <Text className={`${text} text-sm text-center`}>{errorMessage}</Text>
            </View>
          ) : undefined
        }
      />
      )}
    </View>
  );
};

export default CharacterList;
