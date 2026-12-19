import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { ActionRail, type RailAction } from '@/components/discover/action-rail';
import { formatScore10 } from '@/utils/animeUi';
import { RADIUS } from '@/constants/designTokens';
import { VAULT_UI } from '../label';
import { visibleGenres } from '../discover/taxonomy';
import type { VaultFeedItem } from '../discover/engine';

export function reasonLabel(r: VaultFeedItem['reason']): string {
  const d = VAULT_UI.discover;
  switch (r.kind) {
    case 'genre': return r.genre ? d.reasonGenre(r.genre) : d.reasonLiked;
    case 'gem': return d.reasonTop;
    case 'trending': return d.reasonTrending;
    case 'wild': return d.reasonWild;
    default: return d.reasonPopular;
  }
}

function meta(card: VaultFeedItem['cand']['card']): string {
  const parts: string[] = [];
  const score = formatScore10(card.score);
  if (score) parts.push(`★ ${score}`);
  if (card.format) parts.push(card.format.replace('_', ' '));
  if (card.episodes) parts.push(`${card.episodes} ep`);
  if (card.year) parts.push(String(card.year));
  return parts.join(' · ');
}

interface Props {
  item: VaultFeedItem;
  height: number;
  topInset: number;
  bottomInset: number;
  liked: boolean;
  inLibrary: boolean;
  onOpen: (item: VaultFeedItem) => void;
  onAction: (item: VaultFeedItem, a: RailAction) => void;
}

/** Full-screen feed card: same look as the main Discover card, vault data model. */
function Base({ item, height, topInset, bottomInset, liked, inLibrary, onOpen, onAction }: Props) {
  const { card } = item.cand;
  const genres = visibleGenres(card.genres).slice(0, 4);
  const label = reasonLabel(item.reason);
  const pill = {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(10,10,11,0.58)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
  } as const;
  return (
    <View style={{ height, backgroundColor: card.coverColor ?? '#0a0a0b' }}>
      <Pressable style={{ flex: 1 }} onPress={() => onOpen(item)} accessibilityRole="button" accessibilityLabel={`${card.title}. ${label}. ${meta(card)}`}>
        {card.cover ? (
          <ImageWithFallback cachePolicy="memory" source={{ uri: card.cover }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} resizeMode="cover" resizeMethod="scale" fadeInDuration={200} />
        ) : null}
        <LinearGradient
          pointerEvents="none"
          colors={['rgba(0,0,0,0.55)', 'transparent', 'rgba(0,0,0,0.35)', 'rgba(0,0,0,0.92)']}
          locations={[0, 0.22, 0.5, 1]}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        />
        <View style={[pill, { position: 'absolute', top: topInset, left: 16, paddingVertical: 6, paddingHorizontal: 12, maxWidth: '80%' }]}>
          <Text style={{ color: '#f4f4f5', fontSize: 12, fontWeight: '600' }} numberOfLines={1}>{label}</Text>
        </View>
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 16, right: 16, bottom: bottomInset, flexDirection: 'row', alignItems: 'flex-end' }}>
          <View style={{ flex: 1, paddingRight: 12 }} pointerEvents="none">
            <Text style={{ color: '#fff', fontSize: 26, fontWeight: '800' }} numberOfLines={2}>{card.title}</Text>
            <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 13, marginTop: 6 }} numberOfLines={1}>{meta(card)}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 10, gap: 6 }}>
              {genres.map((g) => (
                <View key={g} style={pill}>
                  <Text style={{ color: '#f4f4f5', fontSize: 12 }}>{g}</Text>
                </View>
              ))}
            </View>
            {card.description ? (
              <Text style={{ color: 'rgba(255,255,255,0.8)', fontSize: 14, lineHeight: 20, marginTop: 10 }} numberOfLines={3}>{card.description}</Text>
            ) : null}
          </View>
          <ActionRail liked={liked} inWatchlist={inLibrary} onAction={(a) => onAction(item, a)} />
        </View>
      </Pressable>
    </View>
  );
}

export const VaultFeedCard = React.memo(Base);
