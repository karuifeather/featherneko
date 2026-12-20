import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, ScrollView, Modal, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { useSelector, useDispatch } from 'react-redux';
import { anilistGraphql } from '@/cache/anilistGraphql';
import { cachedQuery } from '@/cache/query';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faBookmark, faEllipsisVertical } from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';
import { RootState } from '@/state/store';
import { removeFromWatchlist, setWatchlistHidden, setWatchlistStatus } from '@/state/watchlistSlice';
import { OverlayHeader } from '@/components/overlay-header';
import { useEdgeToEdgeInsets } from '@/hooks/useEdgeToEdgeInsets';
import { useThemeColors } from '@/hooks/useThemeColors';
import { gridCellStyle, gridColumns, useLayoutBreakpoint } from '@/hooks/useLayoutBreakpoint';
import { ACCENT, SEMANTIC } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { SmartTitle } from '@/components/smart-title';
import BrandButton from '@/components/ui/brand-button';
import {
  WATCHLIST_STATUSES,
  filterWatchlistByStatus,
  sortWatchlist,
  isNewEpisode,
  type WatchlistStatus,
  type WatchlistSort,
} from '@/utils/animeUi';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';
import { CustomListsOverview } from '@/components/lists/custom-lists-overview';

interface AiringInfo {
  episodes: number | null;
  status: string | null;
  next: { episode?: number | null; airingAt?: number | null } | null;
}

type AiringRow = {
  idMal: number;
  episodes: number | null;
  status: string | null;
  nextAiringEpisode: AiringInfo['next'];
};

const AIRING_QUERY = `
  query ($ids: [Int]) {
    Page(page: 1, perPage: 50) {
      media(idMal_in: $ids, type: ANIME) {
        idMal
        episodes
        status
        nextAiringEpisode { episode airingAt }
      }
    }
  }
`;

const SORTS: { key: WatchlistSort; label: string }[] = [
  { key: 'added', label: 'Recently added' },
  { key: 'title', label: 'Title' },
  { key: 'lastWatched', label: 'Last watched' },
];

const EMPTY_ITEMS: never[] = [];
const EMPTY_ENTRIES: never[] = [];
const EMPTY_HISTORY: Record<string, number[]> = {};

type Tab = WatchlistStatus | 'all';
type View_ = 'watchlist' | 'lists';

export default function WatchlistScreen() {
  const router = useRouter();
  const dispatch = useDispatch();
  const allItems = useSelector((state: RootState) => state.watchlist?.items ?? EMPTY_ITEMS);
  const [showHidden, setShowHidden] = useState(false);
  // Hidden items stay out of the list and the counts until revealed (still used for Discover taste).
  const hiddenCount = useMemo(() => allItems.filter((i) => i.hidden).length, [allItems]);
  const items = useMemo(
    () => (showHidden ? allItems : allItems.filter((i) => !i.hidden)),
    [allItems, showHidden]
  );
  const listCount = useSelector((state: RootState) => state.customLists?.lists?.length ?? 0);
  const [view, setView] = useState<View_>('watchlist');
  const continueEntries = useSelector((state: RootState) => state.continueWatching?.entries ?? EMPTY_ENTRIES);
  const watchedByAnime = useSelector((state: RootState) => state.watchHistory?.byAnime ?? EMPTY_HISTORY);
  const { bg, cardBg, text, subtext, border, hex } = useThemeColors();
  const dt = useDisplayTitle();
  // One row per line on phones; wide screens lay rows out in ~380dp columns.
  const columns = gridColumns(useLayoutBreakpoint(), 1, 380);
  const { overlayHeaderHeight, tabBarHeight } = useEdgeToEdgeInsets();
  const [tab, setTab] = useState<Tab>('all');
  const [sort, setSort] = useState<WatchlistSort>('added');
  const [menuMalId, setMenuMalId] = useState<number | null>(null);
  const [airing, setAiring] = useState<Record<number, AiringInfo>>({});

  const idsKey = items.map((i) => i.malId).join(',');
  useEffect(() => {
    if (!idsKey) return;
    let cancelled = false;
    const ids = idsKey.split(',').map(Number).slice(0, 50);
    cachedQuery<AiringRow[]>(
      'ANILIST_AIRING_ALERTS',
      `watchlist:${[...ids].sort((a, b) => a - b).join(',')}`,
      async () => {
        const res = await anilistGraphql<{ data?: { Page?: { media?: AiringRow[] } } }>(
          AIRING_QUERY,
          { ids },
          'ANILIST_AIRING_ALERTS'
        );
        return res?.data?.Page?.media ?? [];
      }
    )
      .then((rows) => {
        if (cancelled) return;
        const media = rows ?? [];
        const map: Record<number, AiringInfo> = {};
        media.forEach((m) => {
          map[m.idMal] = { episodes: m.episodes, status: m.status, next: m.nextAiringEpisode };
        });
        setAiring(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [idsKey]);

  const lastWatchedAt = useMemo(() => {
    const m: Record<number, number> = {};
    (continueEntries ?? []).forEach((e) => {
      m[e.malId] = e.lastWatchedAt ?? 0;
    });
    return m;
  }, [continueEntries]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: items.length };
    WATCHLIST_STATUSES.forEach((s) => {
      c[s.key] = filterWatchlistByStatus(items, s.key).length;
    });
    return c;
  }, [items]);

  const visible = useMemo(
    () => sortWatchlist(filterWatchlistByStatus(items, tab), sort, lastWatchedAt, dt),
    [items, tab, sort, lastWatchedAt, dt]
  );

  const menuItem = allItems.find((i) => i.malId === menuMalId) ?? null;

  // Lists can exist with an empty watchlist; only show the full empty state when both are empty.
  if (allItems.length === 0 && listCount === 0 && view === 'watchlist') {
    return (
      <View className={`flex-1 ${bg}`}>
        <View style={{ flex: 1, paddingTop: overlayHeaderHeight, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 40 }}>
        <View
          className="w-24 h-24 rounded-full items-center justify-center mb-6"
          style={{ backgroundColor: 'rgba(74, 124, 124, 0.2)' }}
        >
          <FontAwesomeIcon icon={faBookmark} size={40} color={ACCENT.primary} />
        </View>
        <Text className={`${text} text-2xl font-bold text-center`}>
          Your watchlist
        </Text>
        <Text
          className={`${subtext} text-center mt-3 leading-5`}
          style={{ maxWidth: 300 }}
        >
          Save shows you want to watch. Tap "Add to Watchlist" on any anime
          page, then find them here.
        </Text>
        <TouchableOpacity onPress={() => setView('lists')} accessibilityRole="button" style={{ marginTop: 14, padding: 8 }}>
          <Text style={{ color: ACCENT.primary, fontWeight: '600' }}>Or make your own lists</Text>
        </TouchableOpacity>
        <View className="mt-10 w-full">
          <BrandButton
            label="Discover anime"
            onPress={() => router.navigate('/(root)/(tabs)/home')}
            fullWidth
          />
        </View>
        </View>
        <OverlayHeader />
      </View>
    );
  }

  const chip = (active: boolean) => ({
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.button,
    backgroundColor: active ? ACCENT.primary : hex.elevated,
  });

  return (
    <View className={`flex-1 ${bg}`}>
      <View style={{ paddingTop: overlayHeaderHeight, paddingBottom: 4 }}>
        <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16 }} accessibilityRole="tablist">
          {(
            [
              { key: 'watchlist', label: 'Watchlist' },
              { key: 'lists', label: `Lists${listCount ? ` ${listCount}` : ''}` },
            ] as { key: View_; label: string }[]
          ).map((v) => {
            const active = view === v.key;
            return (
              <TouchableOpacity
                key={v.key}
                onPress={() => setView(v.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={{ paddingVertical: 2, marginRight: 8 }}
              >
                <Text
                  className={active ? `${text} text-xl font-bold` : 'text-xl font-bold'}
                  style={active ? undefined : { color: hex.textTertiary }}
                >
                  {v.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        {view === 'watchlist' ? (
        <>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingTop: 10 }}
        >
          {([{ key: 'all', label: 'All' }, ...WATCHLIST_STATUSES] as { key: Tab; label: string }[]).map((t) => {
            const active = tab === t.key;
            return (
              <TouchableOpacity
                key={t.key}
                onPress={() => setTab(t.key)}
                style={chip(active)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text style={{ fontSize: 12, fontWeight: '600', color: active ? '#fff' : hex.textSecondary }}>
                  {t.label} {counts[t.key] ?? 0}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingTop: 8, alignItems: 'center' }}
        >
          <Text style={{ fontSize: 11, fontWeight: '600', color: hex.textTertiary, marginRight: 4, textTransform: 'uppercase' }}>
            Sort
          </Text>
          {SORTS.map((s) => {
            const active = sort === s.key;
            return (
              <TouchableOpacity
                key={s.key}
                onPress={() => setSort(s.key)}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: RADIUS.sm,
                  borderWidth: 1,
                  borderColor: active ? ACCENT.primary : 'transparent',
                  backgroundColor: active ? 'rgba(74,124,124,0.2)' : hex.elevated,
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text style={{ fontSize: 11, fontWeight: '600', color: active ? ACCENT.primary : hex.textTertiary }}>
                  {s.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
        </>
        ) : null}
      </View>
      {view === 'lists' ? (
        <CustomListsOverview showHidden={showHidden} bottomPadding={tabBarHeight + 32} />
      ) : (
      <FlatList
        data={visible}
        keyExtractor={(item) => `watchlist-${item.malId}`}
        key={`cols-${columns}`}
        numColumns={columns}
        columnWrapperStyle={columns > 1 ? { justifyContent: 'flex-start' } : undefined}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: tabBarHeight + 32 }}
        ListFooterComponent={
          hiddenCount > 0 ? (
            <TouchableOpacity
              onPress={() => setShowHidden((v) => !v)}
              accessibilityRole="button"
              style={{ alignSelf: 'center', paddingVertical: 14, paddingHorizontal: 16 }}
            >
              <Text style={{ color: hex.textTertiary, fontSize: 12, fontWeight: '600' }}>
                {showHidden ? 'Hide private titles' : `Show hidden (${hiddenCount})`}
              </Text>
            </TouchableOpacity>
          ) : undefined
        }
        ListEmptyComponent={
          <Text className={subtext} style={{ textAlign: 'center', marginTop: 48, fontSize: 14 }}>
            Nothing here yet. Long-press or use the menu on a show to change its status.
          </Text>
        }
        renderItem={({ item, index }) => {
          const info = airing[item.malId];
          const isNew = isNewEpisode(info?.status, info?.next);
          const watched = (watchedByAnime?.[String(item.malId)] ?? []).length;
          const total = info?.episodes ?? null;
          const statusLabel =
            WATCHLIST_STATUSES.find((s) => s.key === (item.status ?? 'plan'))?.label ?? 'Plan to watch';
          return (
            <TouchableOpacity
              onPress={() => router.push(`/(root)/anime/details/${item.malId}`)}
              onLongPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                setMenuMalId(item.malId);
              }}
              activeOpacity={0.9}
              className={`flex-row items-center ${cardBg} rounded-lg overflow-hidden mb-2 ${border}`}
              style={[
                { borderWidth: 1, paddingVertical: 8, paddingLeft: 0, paddingRight: 6 },
                columns > 1 && gridCellStyle(index, columns),
              ]}
            >
              <View>
                <ImageWithFallback
                  source={{ uri: item.coverImage }}
                  style={{ width: 56, height: 80, borderRadius: RADIUS.sm, marginRight: 12 }}
                  resizeMode="cover"
                />
              </View>
              <View className="flex-1 min-w-0">
                <SmartTitle
                  title={dt(item)}
                  maxLines={2}
                  expandable={false}
                  className={`${text} font-semibold text-sm`}
                />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                  <Text style={{ fontSize: 11, color: hex.textSecondary }}>{statusLabel}</Text>
                  {(watched > 0 || total) && (
                    <Text style={{ fontSize: 11, color: hex.textTertiary }}>
                      · {watched}{total ? `/${total}` : ''} watched
                    </Text>
                  )}
                  {item.hidden && (
                    <Text style={{ fontSize: 11, color: hex.textTertiary }}>· Hidden</Text>
                  )}
                  {isNew && (
                    <View style={{ backgroundColor: ACCENT.primary, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1 }}>
                      <Text style={{ color: '#fff', fontSize: 9, fontWeight: '800', letterSpacing: 0.4 }}>NEW EP</Text>
                    </View>
                  )}
                </View>
              </View>
              <TouchableOpacity
                onPress={() => setMenuMalId(item.malId)}
                hitSlop={10}
                style={{ paddingHorizontal: 12, paddingVertical: 10 }}
                accessibilityLabel={`Options for ${dt(item)}`}
                accessibilityRole="button"
              >
                <FontAwesomeIcon icon={faEllipsisVertical} size={16} color={hex.textTertiary} />
              </TouchableOpacity>
            </TouchableOpacity>
          );
        }}
      />
      )}
      <OverlayHeader />

      <Modal visible={menuItem != null} transparent animationType="fade" onRequestClose={() => setMenuMalId(null)}>
        <Pressable
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' }}
          onPress={() => setMenuMalId(null)}
        >
          <Pressable
            style={{
              backgroundColor: hex.surface,
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
              paddingTop: 8,
              paddingBottom: 24,
            }}
            onPress={() => {}}
          >
            <Text numberOfLines={1} style={{ color: hex.textSecondary, fontSize: 13, paddingHorizontal: 20, paddingVertical: 10 }}>
              {menuItem ? dt(menuItem) : ''}
            </Text>
            {WATCHLIST_STATUSES.map((s) => {
              const active = (menuItem?.status ?? 'plan') === s.key;
              return (
                <TouchableOpacity
                  key={s.key}
                  onPress={() => {
                    if (menuItem) dispatch(setWatchlistStatus({ malId: menuItem.malId, status: s.key }));
                    setMenuMalId(null);
                  }}
                  style={{ paddingHorizontal: 20, paddingVertical: 14 }}
                  accessibilityRole="button"
                >
                  <Text style={{ color: active ? ACCENT.primary : hex.text, fontSize: 16, fontWeight: active ? '700' : '400' }}>
                    {active ? '✓ ' : ''}Move to {s.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
            <TouchableOpacity
              onPress={() => {
                if (menuItem) {
                  dispatch(setWatchlistHidden({ malId: menuItem.malId, hidden: !menuItem.hidden }));
                  if (!menuItem.hidden) setShowHidden(false);
                }
                setMenuMalId(null);
              }}
              style={{ paddingHorizontal: 20, paddingVertical: 14 }}
              accessibilityRole="button"
            >
              <Text style={{ color: hex.text, fontSize: 16 }}>
                {menuItem?.hidden ? 'Unhide' : 'Hide from list'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                if (menuItem) dispatch(removeFromWatchlist(menuItem.malId));
                setMenuMalId(null);
              }}
              style={{ paddingHorizontal: 20, paddingVertical: 14 }}
              accessibilityRole="button"
            >
              <Text style={{ color: SEMANTIC.destructive, fontSize: 16 }}>Remove from watchlist</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
