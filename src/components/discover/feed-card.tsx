import React from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { formatScore10 } from '@/utils/animeUi';
import { RADIUS } from '@/constants/designTokens';
import { ActionRail, type RailAction } from './action-rail';
import type { FeedItem } from '@/hooks/useDiscoverFeed';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';

interface Props {
  item: FeedItem;
  height: number;
  topInset: number;
  bottomInset: number;
  liked: boolean;
  inWatchlist: boolean;
  onOpen: (item: FeedItem) => void;
  onAction: (item: FeedItem, a: RailAction) => void;
}

function meta(card: FeedItem['cand']['card']): string {
  const parts: string[] = [];
  const score = formatScore10(card.score);
  if (score) parts.push(`★ ${score}`);
  if (card.format) parts.push(card.format.replace('_', ' '));
  if (card.episodes) parts.push(`${card.episodes} ep`);
  if (card.year) parts.push(String(card.year));
  if (card.status === 'RELEASING') parts.push('Airing');
  return parts.join(' · ');
}

function FeedCardBase({ item, height, topInset, bottomInset, liked, inWatchlist, onOpen, onAction }: Props) {
  const { card } = item.cand;
  const dt = useDisplayTitle();
  const reasonText =
    item.reason.seed && item.reason.seedPrefix != null
      ? `${item.reason.seedPrefix}${dt(item.reason.seed, item.reason.seed.title ?? '')}`
      : item.reason.label;

  const showDebug = () => {
    if (!__DEV__) return;
    const c = item.cand;
    Alert.alert(
      'Why this card',
      `source: ${c.source}${c.flavor ? ` (${c.flavor})` : ''}\nseed: ${c.seedTitle ?? '-'} ×${c.seedCount ?? 0}\nrecRating: ${c.recRating ?? 0}\npoolGenre: ${c.poolGenre ?? '-'}\npopularity: ${card.popularity}\nscore: ${card.score ?? '-'}`
    );
  };

  return (
    <View
      style={{ height, backgroundColor: card.coverColor ?? '#0a0a0b' }}
      accessible
      accessibilityLabel={`${dt(card)}. ${reasonText}. ${meta(card)}. ${card.genres.slice(0, 4).join(', ')}`}
      accessibilityActions={[
        { name: 'activate', label: 'Open details' },
        { name: 'like', label: 'Like' },
        { name: 'watchlist', label: 'Toggle watchlist' },
        { name: 'watched', label: 'Already watched' },
        { name: 'nope', label: 'Not interested' },
      ]}
      onAccessibilityAction={(e) => {
        const n = e.nativeEvent.actionName;
        if (n === 'activate') onOpen(item);
        else onAction(item, n as RailAction);
      }}
    >
      <Pressable style={{ flex: 1 }} onPress={() => onOpen(item)} accessibilityRole="button">
        {card.cover ? (
          <ImageWithFallback
            source={{ uri: card.cover }}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            resizeMode="cover"
            resizeMethod="scale"
            fadeInDuration={200}
          />
        ) : null}
        <LinearGradient
          pointerEvents="none"
          colors={['rgba(0,0,0,0.55)', 'transparent', 'rgba(0,0,0,0.35)', 'rgba(0,0,0,0.92)']}
          locations={[0, 0.22, 0.5, 1]}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        />

        <Pressable
          onLongPress={showDebug}
          style={{
            position: 'absolute',
            top: topInset,
            left: 16,
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: RADIUS.pill,
            backgroundColor: 'rgba(10,10,11,0.58)',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.28)',
            maxWidth: '80%',
          }}
        >
          <Text style={{ color: '#f4f4f5', fontSize: 12, fontWeight: '600' }} numberOfLines={1}>
            {reasonText}
          </Text>
        </Pressable>

        <View
          pointerEvents="box-none"
          style={{ position: 'absolute', left: 16, right: 16, bottom: bottomInset, flexDirection: 'row', alignItems: 'flex-end' }}
        >
          <View style={{ flex: 1, paddingRight: 12 }} pointerEvents="none">
            <Text style={{ color: '#fff', fontSize: 26, fontWeight: '800' }} numberOfLines={2}>
              {dt(card)}
            </Text>
            <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 13, marginTop: 6 }} numberOfLines={1}>
              {meta(card)}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 10, gap: 6 }}>
              {card.genres.slice(0, 4).map((g) => (
                <View
                  key={g}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 4,
                    borderRadius: RADIUS.pill,
                    backgroundColor: 'rgba(10,10,11,0.58)',
                    borderWidth: 1,
                    borderColor: 'rgba(255,255,255,0.28)',
                  }}
                >
                  <Text style={{ color: '#f4f4f5', fontSize: 12 }}>{g}</Text>
                </View>
              ))}
            </View>
            {card.description ? (
              <Text style={{ color: 'rgba(255,255,255,0.8)', fontSize: 14, lineHeight: 20, marginTop: 10 }} numberOfLines={3}>
                {card.description}
              </Text>
            ) : null}
          </View>
          <ActionRail liked={liked} inWatchlist={inWatchlist} onAction={(a) => onAction(item, a)} />
        </View>
      </Pressable>
    </View>
  );
}

export const FeedCard = React.memo(FeedCardBase);
