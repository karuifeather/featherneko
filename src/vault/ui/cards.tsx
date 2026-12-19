import React from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { LinkButton } from '@/components/ui/link-button';
import { PosterSkeleton, Skeleton } from '@/components/ui/skeleton';
import { useShelfCardWidth } from '@/hooks/useShelfCardWidth';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { RADIUS, TYPOGRAPHY } from '@/constants/designTokens';
import { VAULT_UI } from '../label';
import type { VaultCard } from '../types';
import { vaultDetailHref } from './routes';

const badge = {
  position: 'absolute' as const,
  backgroundColor: 'rgba(0,0,0,0.78)',
  borderRadius: 4,
  paddingHorizontal: 5,
  paddingVertical: 2,
};

export interface PosterProps {
  anilistId: number;
  title: string;
  cover: string;
  score?: number | null;
  episodes?: number | null;
  /** Extra badge text (e.g. "Ep 3"). */
  tag?: string;
  /** 0..1 progress bar along the bottom. */
  progress?: number;
  width: number;
  height: number;
  onPress?: () => void;
}

/** Same poster look as the main app's shelf cards, keyed by AniList id. */
export const VaultPoster = React.memo(function VaultPoster({
  anilistId, title, cover, score, episodes, tag, progress, width, height, onPress,
}: PosterProps) {
  const router = useRouter();
  const { text } = useThemeColors();
  return (
    <TouchableOpacity
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        if (onPress) onPress();
        else router.push(vaultDetailHref(anilistId));
      }}
      activeOpacity={0.9}
      style={{ width }}
      accessibilityLabel={`${title}. Double tap to open.`}
      accessibilityRole="button"
    >
      <View style={{ width, height, borderRadius: RADIUS.poster, overflow: 'hidden' }}>
        <ImageWithFallback cachePolicy="memory" source={{ uri: cover }} style={{ width, height, borderRadius: RADIUS.poster }} resizeMode="cover" fadeInDuration={250} />
        {tag ? (
          <View style={[badge, { top: 6, left: 6, backgroundColor: ACCENT.primary }]}>
            <Text style={{ color: '#fff', fontSize: 9, fontWeight: '800', letterSpacing: 0.4 }}>{tag}</Text>
          </View>
        ) : null}
        {score != null && score > 0 ? (
          <View style={[badge, { bottom: progress != null ? 10 : 6, left: 6 }]}>
            <Text style={{ color: '#fff', fontSize: 10, fontWeight: '700' }}>★ {(score / 10).toFixed(1)}</Text>
          </View>
        ) : null}
        {episodes ? (
          <View style={[badge, { bottom: progress != null ? 10 : 6, right: 6 }]}>
            <Text style={{ color: '#fff', fontSize: 10, fontWeight: '600' }}>{episodes} ep</Text>
          </View>
        ) : null}
        {progress != null ? (
          <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, backgroundColor: 'rgba(255,255,255,0.25)' }}>
            <View style={{ width: `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`, height: 3, backgroundColor: ACCENT.primary }} />
          </View>
        ) : null}
      </View>
      <Text
        className={text}
        style={{ fontSize: TYPOGRAPHY.cardTitle.fontSize - 1, fontWeight: TYPOGRAPHY.cardTitle.fontWeight, marginTop: 8, lineHeight: 18 }}
        numberOfLines={2}
        ellipsizeMode="tail"
      >
        {title}
      </Text>
    </TouchableOpacity>
  );
});

export function posterOf(c: VaultCard, size: { width: number; height: number }) {
  return (
    <VaultPoster
      key={c.anilistId}
      anilistId={c.anilistId}
      title={c.title}
      cover={c.cover}
      score={c.score}
      episodes={c.episodes}
      width={size.width}
      height={size.height}
    />
  );
}

/** Horizontal rail with the main app's section-title styling. */
export function VaultShelf({
  title, cards, loading, onSeeAll, children,
}: {
  title: string;
  cards?: VaultCard[];
  loading?: boolean;
  onSeeAll?: () => void;
  children?: React.ReactNode;
}) {
  const { text } = useThemeColors();
  const size = useShelfCardWidth();
  const empty = !loading && !children && (!cards || cards.length === 0);
  if (empty) return null;
  return (
    <View style={{ marginBottom: 28 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, marginBottom: 12 }}>
        <Text
          className={text}
          style={{ fontSize: TYPOGRAPHY.sectionTitle.fontSize, fontWeight: TYPOGRAPHY.sectionTitle.fontWeight, lineHeight: TYPOGRAPHY.sectionTitle.lineHeight }}
        >
          {title}
        </Text>
        {onSeeAll ? <LinkButton label={VAULT_UI.seeAll} onPress={onSeeAll} ariaLabel={`${VAULT_UI.seeAll} ${title}`} /> : null}
      </View>
      {loading && !children && (!cards || cards.length === 0) ? (
        <View style={{ flexDirection: 'row', paddingHorizontal: 16 }}>
          {[0, 1, 2, 3].map((i) => (
            <PosterSkeleton key={i} width={size.width} height={size.height} />
          ))}
        </View>
      ) : (
        <ScrollView horizontal contentContainerStyle={{ gap: 12, paddingHorizontal: 16 }} showsHorizontalScrollIndicator={false}>
          {children ?? cards!.map((c) => posterOf(c, size))}
        </ScrollView>
      )}
    </View>
  );
}

/** Grid cell (3 columns), same as the main app's infinite list cells. */
export const VaultGridCell = React.memo(function VaultGridCell({ card }: { card: VaultCard }) {
  const router = useRouter();
  const { hex } = useThemeColors();
  return (
    <TouchableOpacity
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        router.push(vaultDetailHref(card.anilistId));
      }}
      activeOpacity={0.85}
      style={{ width: '30%', marginBottom: 16 }}
      accessibilityLabel={`${card.title}. Double tap to open.`}
      accessibilityRole="button"
    >
      <ImageWithFallback cachePolicy="memory" source={{ uri: card.cover }} style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: RADIUS.poster }} resizeMode="cover" fadeInDuration={250} />
      <Text style={{ fontSize: TYPOGRAPHY.cardTitle.fontSize - 1, fontWeight: '600', color: hex.text, marginTop: 6 }} numberOfLines={2} ellipsizeMode="tail">
        {card.title}
      </Text>
    </TouchableOpacity>
  );
});

export function GridSkeleton({ count = 9 }: { count?: number }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', paddingHorizontal: 16 }}>
      {Array.from({ length: count }).map((_, i) => (
        <View key={i} style={{ width: '30%', marginBottom: 16 }}>
          <Skeleton width="100%" height={0} style={{ aspectRatio: 3 / 4 }} borderRadius={RADIUS.poster} />
          <Skeleton width="80%" height={12} borderRadius={4} style={{ marginTop: 8 }} />
        </View>
      ))}
    </View>
  );
}
