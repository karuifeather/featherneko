import React, { useRef, useState } from 'react';
import { FlatList, Pressable, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useDispatch, useSelector } from 'react-redux';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faCheck, faPlus } from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { ACCENT } from '@/constants/colors';
import { DARK_HEX, TYPOGRAPHY } from '@/constants/designTokens';
import { addToVaultWatchlist, removeFromVaultWatchlist } from '@/state/vaultSlice';
import type { RootState } from '@/state/store';
import { VAULT_UI } from '../label';
import type { VaultCard } from '../types';
import { vaultDetailHref } from './routes';

const HERO_H = 300;

/** Paged hero carousel in the main app's visual language (full-bleed art, dark scrim, dots). */
export function VaultHero({ items, topInset = 0 }: { items: VaultCard[]; topInset?: number }) {
  const { width } = useWindowDimensions();
  const router = useRouter();
  const dispatch = useDispatch();
  const ids = useSelector((s: RootState) => s.vault?.watchlist ?? []);
  const [index, setIndex] = useState(0);
  const listRef = useRef<FlatList<VaultCard>>(null);
  if (items.length === 0) return null;
  const h = HERO_H + topInset;
  return (
    <View style={{ marginBottom: 24 }}>
      <FlatList
        ref={listRef}
        data={items}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        keyExtractor={(c) => String(c.anilistId)}
        onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
        getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
        renderItem={({ item }) => {
          const inList = ids.some((w) => w.anilistId === item.anilistId);
          return (
            <Pressable
              onPress={() => router.push(vaultDetailHref(item.anilistId))}
              style={{ width, height: h }}
              accessibilityRole="button"
              accessibilityLabel={`${item.title}. Double tap to open.`}
            >
              <ImageWithFallback cachePolicy="memory"
                source={{ uri: item.banner || item.cover }}
                fallbackSource={item.cover ? { uri: item.cover } : undefined}
                style={{ width, height: h }}
                resizeMode="cover"
              />
              <LinearGradient
                colors={['rgba(0,0,0,0.45)', 'transparent', 'rgba(0,0,0,0.55)', 'rgba(0,0,0,0.92)']}
                locations={[0, 0.25, 0.6, 1]}
                style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}
              />
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  if (inList) dispatch(removeFromVaultWatchlist(item.anilistId));
                  else dispatch(addToVaultWatchlist({ anilistId: item.anilistId, title: item.title, cover: item.cover }));
                }}
                accessibilityRole="button"
                accessibilityLabel={inList ? 'Remove from library' : VAULT_UI.details.addToLibrary}
                style={{
                  position: 'absolute', top: topInset + 12, right: 16, flexDirection: 'row', alignItems: 'center',
                  paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: DARK_HEX.cardOverlay,
                }}
              >
                <FontAwesomeIcon icon={inList ? faCheck : faPlus} size={11} color={DARK_HEX.text} />
                <Text style={{ color: DARK_HEX.text, fontSize: 11, fontWeight: '600', marginLeft: 5 }}>
                  {inList ? VAULT_UI.details.inLibrary : 'Library'}
                </Text>
              </TouchableOpacity>
              <View style={{ position: 'absolute', bottom: 24, left: 16, right: 16 }}>
                <Text
                  style={{ fontSize: TYPOGRAPHY.screenTitle.fontSize, fontWeight: '700', color: DARK_HEX.text, lineHeight: TYPOGRAPHY.screenTitle.lineHeight, textShadowColor: 'rgba(0,0,0,0.85)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 6 }}
                  numberOfLines={2}
                >
                  {item.title}
                </Text>
                {item.description ? (
                  <Text style={{ color: 'rgba(244,244,245,0.88)', fontSize: 13, lineHeight: 18, marginTop: 6 }} numberOfLines={2}>
                    {item.description}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          );
        }}
      />
      <View style={{ flexDirection: 'row', gap: 6, marginTop: 12, paddingHorizontal: 16 }}>
        {items.map((c, i) => (
          <View
            key={c.anilistId}
            style={{ width: i === index ? 20 : 6, height: 6, borderRadius: 3, backgroundColor: i === index ? ACCENT.primary : 'rgba(128,128,128,0.4)' }}
          />
        ))}
      </View>
    </View>
  );
}
