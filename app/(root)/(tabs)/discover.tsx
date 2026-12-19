import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, FlatList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useDispatch, useSelector } from 'react-redux';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChartSimple, faSliders } from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';
import type { RootState } from '@/state/store';
import { setSeedGenres, skipPicker } from '@/state/tasteSlice';
import { useDiscoverFeed, type FeedItem } from '@/hooks/useDiscoverFeed';
import { useEdgeToEdgeInsets } from '@/hooks/useEdgeToEdgeInsets';
import { useThemeColors } from '@/hooks/useThemeColors';
import { FeedCard } from '@/components/discover/feed-card';
import { FeedEndCard } from '@/components/discover/feed-end-card';
import { GenrePicker } from '@/components/discover/genre-picker';
import { UndoToast } from '@/components/discover/undo-toast';
import type { RailAction } from '@/components/discover/action-rail';
import { ACCENT } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';
import { prefetchImages } from '@/utils/prefetchImages';
import type { ActionKind } from '@/discover/types';

const END_KEY = '__end__';
const MORE_KEY = '__more__';
type Row = FeedItem | { end: true } | { more: 'loading' | 'error' };
const isEnd = (r: Row): r is { end: true } => (r as { end?: boolean }).end === true;
const isMore = (r: Row): r is { more: 'loading' | 'error' } => (r as { more?: string }).more != null;

type ViewableToken = { index?: number | null; isViewable: boolean };
const VIEWABILITY = { itemVisiblePercentThreshold: 60 };

export default function DiscoverScreen() {
  const router = useRouter();
  const dispatch = useDispatch();
  const { top, tabBarHeight } = useEdgeToEdgeInsets();
  const { bg, text, subtext } = useThemeColors();
  const feed = useDiscoverFeed();
  const events = useSelector((s: RootState) => s.taste.events);
  const seedGenres = useSelector((s: RootState) => s.taste.seedGenres);
  const watchlist = useSelector((s: RootState) => s.watchlist?.items);
  const inList = useMemo(() => new Set((watchlist ?? []).map((i) => i.malId)), [watchlist]);

  const [height, setHeight] = useState(0);
  const [tuning, setTuning] = useState(false);
  const listRef = useRef<FlatList<Row>>(null);
  const indexRef = useRef(0);

  const rows: Row[] = useMemo(() => {
    if (feed.status === 'end') return [...feed.queue, { end: true as const }];
    // A trailing card is only needed while refilling is slow or has failed; otherwise it is invisible.
    if (feed.queue.length > 0 && feed.moreState !== 'idle') {
      return [...feed.queue, { more: feed.moreState }];
    }
    return feed.queue;
  }, [feed.queue, feed.status, feed.moreState]);

  // onViewableItemsChanged must be a stable function; route through a ref for fresh callbacks.
  const onIndexRef = useRef(feed.onIndexChange);
  onIndexRef.current = feed.onIndexChange;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const onViewable = useRef(({ viewableItems }: { viewableItems: ViewableToken[] }) => {
    const first = viewableItems.find((v) => v.isViewable && v.index != null);
    if (first?.index != null) {
      prefetchImages([1, 2, 3].map((d) => (rowsRef.current[first.index! + d] as FeedItem | undefined)?.cand?.card?.cover));
      indexRef.current = first.index;
      onIndexRef.current(first.index);
    }
  }).current;

  const advance = useCallback(() => {
    setTimeout(() => {
      const next = indexRef.current + 1;
      if (next < rows.length) listRef.current?.scrollToIndex({ index: next, animated: true });
    }, 250);
  }, [rows.length]);

  const handleAction = useCallback(
    (item: FeedItem, a: RailAction) => {
      const kind = a as ActionKind;
      const res = feed.act(kind, item.cand);
      if (res.advance) advance();
    },
    [feed, advance]
  );

  const handleOpen = useCallback(
    (item: FeedItem) => {
      feed.open(item.cand);
      router.push(`/(root)/anime/details/${item.cand.card.malId}`);
    },
    [feed, router]
  );

  // The list is never unmounted by picker/spinner/tune state (that reset it to the top). Those
  // are overlays drawn above it.
  const showPicker = feed.needsPicker || tuning;
  const showSpinner = feed.resolving && !tuning;

  // Android back closes the Tune sheet instead of leaving the tab.
  useFocusEffect(
    useCallback(() => {
      if (!tuning) return undefined;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        setTuning(false);
        return true;
      });
      return () => sub.remove();
    }, [tuning])
  );

  const bottomInset = tabBarHeight + 16;

  return (
    <View className={`flex-1 ${bg}`} onLayout={(e) => setHeight(Math.round(e.nativeEvent.layout.height))}>
      {height > 0 ? (
        <FlatList
          ref={listRef}
          data={rows}
          keyExtractor={(r) => (isEnd(r) ? END_KEY : isMore(r) ? MORE_KEY : String(r.cand.card.malId))}
          renderItem={({ item }) =>
            isMore(item) ? (
              <View className={bg} style={{ height, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
                {item.more === 'loading' ? (
                  <>
                    <ActivityIndicator color={ACCENT.primary} />
                    <Text className={`${subtext} mt-3`}>Finding more for you…</Text>
                  </>
                ) : (
                  <>
                    <Text className={`${text} text-lg font-semibold text-center`}>Couldn't load more</Text>
                    <Text className={`${subtext} text-center mt-2`}>You may be offline. Your feed is kept as is.</Text>
                    <TouchableOpacity
                      onPress={feed.loadMore}
                      accessibilityRole="button"
                      style={{ marginTop: 16, paddingHorizontal: 22, paddingVertical: 12, borderRadius: RADIUS.pill, backgroundColor: ACCENT.primary }}
                    >
                      <Text style={{ color: '#fff', fontWeight: '700' }}>Retry</Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
            ) : isEnd(item) ? (
              <FeedEndCard
                height={height}
                onSurprise={() => {
                  feed.setMode('surprise');
                  listRef.current?.scrollToOffset({ offset: 0, animated: false });
                }}
                onTune={() => setTuning(true)}
                onResetSkips={feed.resetSkipList}
              />
            ) : (
              <FeedCard
                item={item}
                height={height}
                topInset={top + 64}
                bottomInset={bottomInset}
                liked={events[String(item.cand.card.malId)]?.k === 'like'}
                inWatchlist={inList.has(item.cand.card.malId)}
                onOpen={handleOpen}
                onAction={handleAction}
              />
            )
          }
          // Snap by interval instead of pagingEnabled + decelerationRate="fast": that pair made
          // Android snap back unless you dragged ~half the screen. With interval snapping any
          // deliberate swipe moves exactly one card and a slow drag settles on the nearest one.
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

      {rows.length === 0 && !showPicker ? (
        <View
          pointerEvents="box-none"
          style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }]}
        >
          {feed.status === 'error' ? (
            <>
              <Text className={`${text} text-lg font-semibold text-center`}>Couldn't load recommendations</Text>
              <Text className={`${subtext} text-center mt-2`}>Check your connection and try again.</Text>
              <TouchableOpacity
                onPress={feed.retry}
                accessibilityRole="button"
                style={{ marginTop: 16, paddingHorizontal: 22, paddingVertical: 12, borderRadius: RADIUS.pill, backgroundColor: ACCENT.primary }}
              >
                <Text style={{ color: '#fff', fontWeight: '700' }}>Retry</Text>
              </TouchableOpacity>
            </>
          ) : (
            <ActivityIndicator
              color={ACCENT.primary}
              accessibilityLabel={showSpinner ? 'Loading' : 'Loading recommendations'}
            />
          )}
        </View>
      ) : null}

      {/* Header: mode toggle + tune. Floats over the feed. */}
      <View
        pointerEvents="box-none"
        style={{ position: 'absolute', top: top + 8, left: 16, right: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
      >
        <View
          style={{
            flexDirection: 'row',
            padding: 3,
            borderRadius: RADIUS.pill,
            backgroundColor: 'rgba(10,10,11,0.62)',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.2)',
          }}
        >
          {(['foryou', 'surprise'] as const).map((m) => {
            const on = feed.mode === m;
            return (
              <TouchableOpacity
                key={m}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => {
                  if (on) return;
                  Haptics.selectionAsync();
                  feed.setMode(m);
                  listRef.current?.scrollToOffset({ offset: 0, animated: false });
                }}
                style={{
                  paddingHorizontal: 16,
                  paddingVertical: 8,
                  borderRadius: RADIUS.pill,
                  backgroundColor: on ? ACCENT.primary : 'transparent',
                }}
              >
                <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>{m === 'foryou' ? 'For you' : 'Surprise'}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
        <TouchableOpacity
          onPress={() => router.push('/discover-taste')}
          accessibilityRole="button"
          accessibilityLabel="Your taste profile"
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'rgba(10,10,11,0.62)',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.2)',
          }}
        >
          <FontAwesomeIcon icon={faChartSimple} size={16} color="#f4f4f5" />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setTuning(true)}
          accessibilityRole="button"
          accessibilityLabel="Tune genres"
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'rgba(10,10,11,0.62)',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.2)',
          }}
        >
          <FontAwesomeIcon icon={faSliders} size={16} color="#f4f4f5" />
        </TouchableOpacity>
        </View>
      </View>

      <UndoToast
        undo={feed.undo}
        top={top + 108}
        onUndo={() => {
          // Undo can be tapped after the feed auto-advanced: bring the restored card back.
          const id = feed.undoLast();
          const idx = id == null ? -1 : feed.queue.findIndex((q) => q.cand.card.malId === id);
          if (idx >= 0 && idx !== indexRef.current) {
            listRef.current?.scrollToIndex({ index: idx, animated: true });
          }
        }}
        onLoved={() => {
          const id = feed.undo?.payload.malId;
          const item = feed.queue.find((q) => q.cand.card.malId === id);
          if (item) feed.upgradeToLoved(item.cand);
          else feed.dismissUndo();
        }}
        onDismiss={feed.dismissUndo}
      />

      {showPicker ? (
        <View style={StyleSheet.absoluteFill} className={bg}>
          <GenrePicker
            mature={feed.mature}
            initial={seedGenres}
            topInset={top}
            bottomInset={tabBarHeight}
            onCancel={tuning && !feed.needsPicker ? () => setTuning(false) : undefined}
            onDone={(g) => {
              dispatch(setSeedGenres(g));
              setTuning(false);
            }}
            onSkip={() => {
              dispatch(skipPicker());
              setTuning(false);
            }}
          />
        </View>
      ) : null}
      {showSpinner && !showPicker ? (
        <View style={StyleSheet.absoluteFill} className={bg}>
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={ACCENT.primary} accessibilityLabel="Loading" />
          </View>
        </View>
      ) : null}
    </View>
  );
}
