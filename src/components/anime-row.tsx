import React from 'react';
import { useRouter } from 'expo-router';
import { Text, TouchableOpacity, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import AnimeRow from './row';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { useThemeColors } from '@/hooks/useThemeColors';
import { useShelfCardWidth } from '@/hooks/useShelfCardWidth';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';
import { ACCENT } from '@/constants/colors';
import { isNewEpisode } from '@/utils/animeUi';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';

interface Anime {
  id: number;
  idMal: number;
  title: { romaji: string; english: string };
  coverImage: { large: string };
  bannerImage: string;
  averageScore?: number | null;
  episodes?: number | null;
  status?: string | null;
  nextAiringEpisode?: { episode?: number | null; airingAt?: number | null } | null;
}

const badgeBase = {
  position: 'absolute' as const,
  backgroundColor: 'rgba(0,0,0,0.78)',
  borderRadius: 4,
  paddingHorizontal: 5,
  paddingVertical: 2,
};

const AnimeRowForAnime: React.FC<{ data: Anime[]; title: string }> = ({
  data,
  title,
}) => {
  const router = useRouter();
  const { text } = useThemeColors();
  const dt = useDisplayTitle();
  const { width, height } = useShelfCardWidth();

  return (
    <AnimeRow
      title={title}
      data={data}
      renderItem={(anime) => {
        const animeTitle = dt(anime.title, 'Unknown Title');
        const isNew = isNewEpisode(anime.status, anime.nextAiringEpisode);
        return (
          <TouchableOpacity
            key={`${anime.idMal}`}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              router.push(`/(root)/anime/details/${anime.idMal}`);
            }}
            activeOpacity={0.9}
            style={{ width }}
            accessibilityLabel={`${animeTitle}. Double tap to open.`}
            accessibilityRole="button"
          >
            <View style={{ width, height, borderRadius: RADIUS.poster, overflow: 'hidden' }}>
              <ImageWithFallback
                source={{ uri: anime.coverImage.large }}
                style={{ width, height, borderRadius: RADIUS.poster }}
                resizeMode="cover"
                fadeInDuration={250}
              />
              {isNew && (
                <View style={[badgeBase, { top: 6, left: 6, backgroundColor: ACCENT.primary }]}>
                  <Text style={{ color: '#fff', fontSize: 9, fontWeight: '800', letterSpacing: 0.4 }}>
                    NEW EP
                  </Text>
                </View>
              )}
              {anime.averageScore != null && anime.averageScore > 0 && (
                <View style={[badgeBase, { bottom: 6, left: 6 }]}>
                  <Text style={{ color: '#fff', fontSize: 10, fontWeight: '700' }}>
                    ★ {(anime.averageScore / 10).toFixed(1)}
                  </Text>
                </View>
              )}
              {anime.episodes != null && anime.episodes > 0 && (
                <View style={[badgeBase, { bottom: 6, right: 6 }]}>
                  <Text style={{ color: '#fff', fontSize: 10, fontWeight: '600' }}>
                    {anime.episodes} ep
                  </Text>
                </View>
              )}
            </View>
            <Text
              className={text}
              style={{
                fontSize: TYPOGRAPHY.cardTitle.fontSize - 1,
                fontWeight: TYPOGRAPHY.cardTitle.fontWeight,
                marginTop: 8,
                lineHeight: 18,
              }}
              numberOfLines={2}
              ellipsizeMode="tail"
            >
              {animeTitle}
            </Text>
          </TouchableOpacity>
        );
      }}
    />
  );
};

export default AnimeRowForAnime;
