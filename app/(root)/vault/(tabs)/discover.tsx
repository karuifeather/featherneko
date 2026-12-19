import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RailAction } from '@/components/discover/action-rail';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';
import { prefetchImages } from '@/utils/prefetchImages';
import { VAULT_UI } from '@/vault/label';
import type { VaultFeedItem, VaultFeedMode } from '@/vault/discover/engine';
import { VaultFeedCard } from '@/vault/ui/feed-card';
import { useVaultFeed } from '@/vault/ui/useVaultFeed';
import { VaultUndoToast, type VaultUndo } from '@/vault/ui/undo-toast';
import { vaultDetailHref } from '@/vault/ui/routes';

const VIEWABILITY = { itemVisiblePercentThreshold: 60 };
type Row = VaultFeedItem | { end: true } | { more: 'loading' | 'error' };
const isEnd = (r: Row): r is { end: true } => (r as { end?: boolean }).end === true;
const isMore = (r: Row): r is { more: 'loading' | 'error' } => (r as { more?: string }).more != null;

export default function VaultDiscover() {
  const router = useRouter();
  const { bg, text, subtext } = useThemeColors();
  const insets = useSafeAreaInsets();
  const feed = useVaultFeed();
  const [height, setHeight] = useState(0);
  const listRef = useRef<FlatList<Row>>(null);
  const indexRef = useRef(0);
  const [undo, setUndo] = useState<VaultUndo | null>(null);

  const rows: Row[] = useMemo(() => {
    if (feed.status === 'end') return [...feed.queue, { end: true as const }];
    if (feed.queue.length > 0 && feed.moreState !== 'idle') return [...feed.queue, { more: feed.moreState }];
    return feed.queue;
  }, [feed.queue, feed.status, feed.moreState]);

  const onIdx = useRef(feed.onIndexChange);
  onIdx.current = feed.onIndexChange;
  const onViewable = useRef(({ viewableItems }: { viewableItems: { index?: number | null; isViewable: boolean }[] }) => {
    const first = viewableItems.find((v) => v.isViewable && v.index != null);
    if (first?.index != null) {
      prefetchImages([1, 2, 3].map((d) => (rowsRef.current[first.index! + d] as VaultFeedItem | undefined)?.cand?.card?.cover), 'memory'); // vault images never touch disk
      indexRef.current = first.index;
      onIdx.current(first.index);
    }
  }).current;

  const advance = useCallback(() => {
    setTimeout(() => {
      const next = indexRef.current + 1;
      if (next < rows.length) listRef.current?.scrollToIndex({ index: next, animated: true });
    }, 250);
  }, [rows.length]);

  const onAction = useCallback(
    (item: VaultFeedItem, a: RailAction) => {
      const wasNope = a === 'nope';
      if (feed.act(a, item.cand.card)) advance();
      if (wasNope) setUndo({ id: item.cand.card.anilistId, title: item.cand.card.title, nonce: Date.now() });
    },
    [feed, advance]
  );
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const onUndo = useCallback(
    (u: VaultUndo) => {
      feed.undismiss(u.id);
      setUndo(null);
      // The card never left the queue, so it is restored in place; bring it back into view.
      const idx = rowsRef.current.findIndex((r) => !isEnd(r) && !isMore(r) && r.cand.card.anilistId === u.id);
      if (idx >= 0) setTimeout(() => listRef.current?.scrollToIndex({ index: idx, animated: true }), 300);
    },
    [feed]
  );
  const expireUndo = useCallback(() => setUndo(null), []);
  const onOpen = useCallback((item: VaultFeedItem) => router.push(vaultDetailHref(item.cand.card.anilistId)), [router]);
  const setMode = (m: VaultFeedMode) => {
    if (m === feed.mode) return;
    Haptics.selectionAsync();
    feed.setMode(m);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  };

  const retryBtn = (onPress: () => void) => (
    <TouchableOpacity onPress={onPress} accessibilityRole="button" style={{ marginTop: 16, paddingHorizontal: 22, paddingVertical: 12, borderRadius: RADIUS.pill, backgroundColor: ACCENT.primary }}>
      <Text style={{ color: '#fff', fontWeight: '700' }}>{VAULT_UI.retry}</Text>
    </TouchableOpacity>
  );

  return (
    <View className={`flex-1 ${bg}`} onLayout={(e) => setHeight(Math.round(e.nativeEvent.layout.height))}>
      {height > 0 ? (
        <FlatList
          ref={listRef}
          data={rows}
          keyExtractor={(r) => (isEnd(r) ? '__end__' : isMore(r) ? '__more__' : String(r.cand.card.anilistId))}
          renderItem={({ item }) =>
            isMore(item) ? (
              <View className={bg} style={{ height, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
                {item.more === 'loading' ? (
                  <ActivityIndicator color={ACCENT.primary} />
                ) : (
                  <>
                    <Text className={`${text} text-lg font-semibold text-center`}>{VAULT_UI.loadFailed}</Text>
                    {retryBtn(feed.loadMore)}
                  </>
                )}
              </View>
            ) : isEnd(item) ? (
              <View className={bg} style={{ height, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
                <Text className={`${text} text-2xl font-bold text-center`}>{VAULT_UI.discover.endTitle}</Text>
                <Text className={`${subtext} text-center mt-2`}>{VAULT_UI.discover.endBody}</Text>
                <TouchableOpacity
                  onPress={() => setMode('surprise')}
                  accessibilityRole="button"
                  style={{ marginTop: 16, paddingHorizontal: 22, paddingVertical: 12, borderRadius: RADIUS.pill, backgroundColor: ACCENT.primary }}
                >
                  <Text style={{ color: '#fff', fontWeight: '700' }}>{VAULT_UI.discover.surprise}</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <VaultFeedCard
                item={item}
                height={height}
                topInset={64}
                bottomInset={insets.bottom + 24}
                liked={feed.likedIds.has(item.cand.card.anilistId)}
                inLibrary={feed.libraryIds.has(item.cand.card.anilistId)}
                onOpen={onOpen}
                onAction={onAction}
              />
            )
          }
          snapToInterval={height}
          snapToAlignment="start"
          disableIntervalMomentum
          decelerationRate="normal"
          onEndReachedThreshold={0.5}
          onEndReached={feed.loadMore}
          showsVerticalScrollIndicator={false}
          getItemLayout={(_, i) => ({ length: height, offset: height * i, index: i })}
          windowSize={3}
          initialNumToRender={1}
          maxToRenderPerBatch={2}
          removeClippedSubviews
          viewabilityConfig={VIEWABILITY}
          onViewableItemsChanged={onViewable}
        />
      ) : null}

      {rows.length === 0 ? (
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }]}>
          {feed.status === 'error' ? (
            <>
              <Text className={`${text} text-lg font-semibold text-center`}>{VAULT_UI.loadFailed}</Text>
              {retryBtn(feed.retry)}
            </>
          ) : (
            <ActivityIndicator color={ACCENT.primary} accessibilityLabel={VAULT_UI.loading} />
          )}
        </View>
      ) : null}

      <VaultUndoToast undo={undo} top={56} onUndo={onUndo} onExpire={expireUndo} />

      <View pointerEvents="box-none" style={{ position: 'absolute', top: 8, left: 16, right: 16, flexDirection: 'row' }}>
        <View style={{ flexDirection: 'row', padding: 3, borderRadius: RADIUS.pill, backgroundColor: 'rgba(10,10,11,0.62)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' }}>
          {(['foryou', 'surprise'] as const).map((m) => {
            const on = feed.mode === m;
            return (
              <TouchableOpacity
                key={m}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => setMode(m)}
                style={{ paddingHorizontal: 16, paddingVertical: 8, borderRadius: RADIUS.pill, backgroundColor: on ? ACCENT.primary : 'transparent' }}
              >
                <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>{m === 'foryou' ? VAULT_UI.discover.forYou : VAULT_UI.discover.surprise}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
    </View>
  );
}
