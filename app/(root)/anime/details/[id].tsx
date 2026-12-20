import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { View, Text, ActivityIndicator, Animated, BackHandler, Share } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useStartWatching } from '@/context/player-session';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDispatch, useSelector } from 'react-redux';
import * as Haptics from 'expo-haptics';

import AnimeRecommendation from '@/components/recom-grid';
import EpisodesList from '@/components/episodes-list';
import { useSelectedAnime } from '@/context/anime-provider';
import AnimeDetails from '@/components/anime-details';
import ReviewsComponent from '@/components/review';
import CharacterList from '@/components/character-list';
import { PremiumTabNav } from '@/components/ui/premium-tab-nav';
import {
  CollapsibleHero,
  HERO_COLLAPSE_RANGE,
  HERO_COLLAPSED_HEIGHT,
  HERO_RESET_FLAG,
} from '@/components/collapsible-hero';
import { createHeroScrollGate } from '@/components/hero-scroll-gate';
import { removeFromWatchlist, setWatchlistStatus, type WatchlistItem } from '@/state/watchlistSlice';
import { WatchlistAddControl } from '@/components/watchlist-add-control';
import { AddToListSheet } from '@/components/add-to-list-sheet';
import type { ListAnime } from '@/state/customListsSlice';
import type { RootState } from '@/state/store';
import { useResumeInfo } from '@/hooks/useResumeInfo';
import { buildWatchCta } from '@/utils/animeUi';
import { selectPlaybackPrefs } from '@/state/settingsSlice';
import { useFillerKinds } from '@/hooks/useFillerGuide';
import { isFillerEpisode, type FillerAnimeInput } from '@/utils/fillerList';
import { selectWatchlistMalIds } from '@/state/selectors';
import { useThemeColors } from '@/hooks/useThemeColors';
import { BrandButton } from '@/components/ui/brand-button';
import { ACCENT } from '@/constants/colors';
import { subscribe } from '@/cache/query/subscribe';
import { STABLE_NS, VOLATILE_NS, stableKey, volatileKey } from '@/cache/query/batchVolatile';
import { detailsFromLegacy, loadDetails, readCachedDetails } from '@/metadata';
import type { MetadataProviderId } from '@/metadata/types';
import { defaultSourceLabel } from '@/cache/source/sourceHealthView';
import { titleFields } from '@/utils/displayTitle';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';
import { buildAnimeShare } from '@/utils/shareLinks';
import { useLayoutBreakpoint } from '@/hooks/useLayoutBreakpoint';

const TAB_BAR_HEIGHT = 57;

export default function AnimeDetailsScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const startWatching = useStartWatching();
  const insets = useSafeAreaInsets();
  const dispatch = useDispatch();
  const { bg, text, textSecondary, isDark } = useThemeColors();
  const dt = useDisplayTitle();
  const bp = useLayoutBreakpoint();
  // Wide (tablet) screens: Details sits in a fixed left pane, the other tabs on the right.
  const twoPane = bp.isWide;
  const watchlistIds = useSelector(selectWatchlistMalIds);
  const { selectedAnime, setSelectedAnime } = useSelectedAnime();
  // The shared selected anime can still be the previous title while this route's data resolves;
  // only trust its status/episodes once it matches the route id. Resume info is keyed by the route.
  const routeMalId = Number(id);
  // Neutral view of the context record (AniList or a fallback provider); the screen never reads
  // the provider schema itself.
  const details = useMemo(() => detailsFromLegacy(selectedAnime), [selectedAnime]);
  const selectedIsCurrent = details?.malId === routeMalId;
  const resumeInfo = useResumeInfo(Number.isInteger(routeMalId) && routeMalId > 0 ? routeMalId : null);
  const skipFiller = useSelector(selectPlaybackPrefs).skipFiller;
  // Same (shared, cached) guide the episode list loads for its badges.
  const fillerKinds = useFillerKinds(selectedIsCurrent ? (selectedAnime as FillerAnimeInput | null) : null);
  const watchCta = buildWatchCta(
    resumeInfo,
    selectedIsCurrent ? details?.episodes ?? undefined : undefined,
    skipFiller && fillerKinds ? (n) => isFillerEpisode(fillerKinds, n) : undefined
  );
  // Nothing has aired yet: don't offer "Resume/Start Ep 1" (it opens the player and hunts streams).
  const notYetReleased = selectedIsCurrent && details?.status === 'NOT_YET_RELEASED';
  const releaseDate = (() => {
    const d = details?.startDate;
    if (!d?.year) return null;
    const dt = new Date(d.year, (d.month ?? 1) - 1, d.day ?? 1);
    return dt.toLocaleDateString(undefined, {
      year: 'numeric',
      ...(d.month ? { month: 'short' as const } : {}),
      ...(d.day ? { day: 'numeric' as const } : {}),
    });
  })();
  const [addCandidate, setAddCandidate] = useState<Omit<WatchlistItem, 'status' | 'addedAt'> | null>(null);
  const [listCandidate, setListCandidate] = useState<ListAnime | null>(null);
  const inCustomList = useSelector((s: RootState) =>
    (s.customLists?.lists ?? []).some((l) => l.itemIds.includes(routeMalId))
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rateLimited, setRateLimited] = useState(false);
  /** Metadata provider of the record on screen (AniList, or a Jikan / Kitsu fallback). */
  const [detailsProvider, setDetailsProvider] = useState<MetadataProviderId | null>(null);
  const [cooldownSecondsLeft, setCooldownSecondsLeft] = useState<number | null>(null);
  const [selectedTab, setSelectedTab] = useState<
    'Details' | 'Episodes' | 'Characters' | 'Recommendations' | 'Reviews'
  >('Details');
  // Scroll offset of whichever tab list is on screen. The hero, its content layers and the tab
  // strip all follow it continuously; the lists themselves never change size while scrolling.
  const scrollY = useRef(new Animated.Value(0)).current;
  // Only user drags move the hero: unrequested list scrolls (Android focus/layout scrolls while page
  // data streams in) used to collapse it for ~1.5s on first open, dimming the CTA.
  const heroGate = useRef(createHeroScrollGate()).current;
  // Fixed so the body offset never changes after the first frame (no late onLayout re-measure).
  const tabBarHeight = TAB_BAR_HEIGHT;
  const closeReviewRef = useRef<(() => boolean) | null>(null);
  // Quiet retry while a partial record (from Home/Discover) is on screen; cleared on leave/id change.
  const partialRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const partialRetryCount = useRef(0);

  // Back from an open review returns to the "All reviews" list first, then leaves the screen.
  const handleBack = useCallback(() => {
    if (closeReviewRef.current?.()) return;
    router.back();
  }, [router]);
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => closeReviewRef.current?.() ?? false);
      return () => sub.remove();
    }, [])
  );

  const handleTabPress = useCallback((tab: string) => {
    setSelectedTab(tab as 'Details' | 'Episodes' | 'Characters' | 'Recommendations' | 'Reviews');
    // The incoming tab's list mounts at offset 0, so the hero must be fully expanded again.
    heroGate.reset();
    scrollY.setValue(0);
  }, [scrollY, heroGate]);

  const fetchAnimeByMalId = async (mal_id: number) => {
    setError(null);
    let showingPartial = false;
    try {
      // Cached details render immediately; the volatile segment (status, next airing, scores)
      // is revalidated in the background by the batcher and pushed back via subscribe below.
      // A partial record saved by Home/Discover renders at once while the details-only fields load.
      // Falls back to Jikan / Kitsu when AniList is unavailable and nothing is cached.
      const result = await loadDetails(mal_id, {
        onPartial: (partial) => {
          showingPartial = true;
          setSelectedAnime(partial.legacy);
          setLoading(false);
        },
      });
      if (result) {
        setDetailsProvider(result.provider);
        setSelectedAnime(result.legacy);
        setLoading(false);
        // A fallback record is on screen: quietly retry AniList for the full record.
        if (result.data.partial && result.provider !== 'anilist' && partialRetryCount.current < 5) {
          partialRetryCount.current += 1;
          if (partialRetryRef.current) clearTimeout(partialRetryRef.current);
          partialRetryRef.current = setTimeout(() => {
            partialRetryRef.current = null;
            fetchAnimeByMalId(mal_id);
          }, 60_000);
        }
      }
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (__DEV__) console.warn('Anime data failed:', status ?? (err as Error)?.message);
      if (showingPartial && partialRetryCount.current < 5) {
        partialRetryCount.current += 1;
        // Partial record is on screen: keep it and retry the details-only fields quietly
        // (Reviews / Recommendations tabs appear once they arrive).
        if (partialRetryRef.current) clearTimeout(partialRetryRef.current);
        partialRetryRef.current = setTimeout(() => {
          partialRetryRef.current = null;
          fetchAnimeByMalId(mal_id);
        }, status === 429 ? 60_000 : 20_000);
        return;
      }
      if (status === 429) {
        setRateLimited(true);
        setCooldownSecondsLeft(60);
        const intervalId = setInterval(() => {
          setCooldownSecondsLeft((s) => {
            if (s == null || s <= 1) {
              clearInterval(intervalId);
              setRateLimited(false);
              setCooldownSecondsLeft(null);
              fetchAnimeByMalId(mal_id);
              return null;
            }
            return s - 1;
          });
        }, 1000);
        return;
      }
      // Retries used up: keep the partial record on screen rather than an error page.
      if (!showingPartial) setError('Failed to load anime. Pull to retry.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    heroGate.reset();
    scrollY.setValue(0);
    fetchAnimeByMalId(Number(id));
    partialRetryCount.current = 0;
    return () => {
      if (partialRetryRef.current) clearTimeout(partialRetryRef.current);
      partialRetryRef.current = null;
    };
  }, [id]);

  // Coming back from another title (e.g. opened via "More like this") leaves the shared selected
  // anime pointing at that other title. Re-sync it from cache when this screen regains focus.
  useFocusEffect(
    useCallback(() => {
      const malId = Number(id);
      if (!Number.isInteger(malId) || malId < 1) return undefined;
      let cancelled = false;
      void readCachedDetails(malId).then((r) => {
        if (!cancelled && r) setSelectedAnime(r.legacy);
      });
      return () => {
        cancelled = true;
      };
    }, [id, setSelectedAnime])
  );

  // Background revalidation of the volatile (or a status-changed stable) segment updates the
  // screen without a reload. Notifications fire only when the stored content changed.
  useEffect(() => {
    const malId = Number(id);
    if (!Number.isInteger(malId) || malId < 1) return;
    let cancelled = false;
    const reload = async () => {
      const r = await readCachedDetails(malId);
      if (!cancelled && r) setSelectedAnime(r.legacy);
    };
    const offs = [
      subscribe(VOLATILE_NS, volatileKey(malId), () => void reload()),
      subscribe(STABLE_NS, stableKey(malId), () => void reload()),
    ];
    return () => {
      cancelled = true;
      offs.forEach((off) => off());
    };
  }, [id]);

  const scrollProps = useMemo(
    () => ({
      // Each list's scroll event; contentOffset.y drives scrollY only when the gate accepts it.
      onScroll: ((e: { nativeEvent?: { contentOffset?: { y?: number }; [HERO_RESET_FLAG]?: boolean } }) => {
        const ne = e?.nativeEvent;
        if (ne?.[HERO_RESET_FLAG]) heroGate.reset();
        const y = heroGate.accept(ne?.contentOffset?.y ?? 0);
        if (y != null) scrollY.setValue(y);
      }) as never,
      onScrollBeginDrag: heroGate.onDragBegin,
      onScrollEndDrag: heroGate.onDragEnd,
      onMomentumScrollBegin: heroGate.onMomentumBegin,
      onMomentumScrollEnd: heroGate.onMomentumEnd,
      scrollEventThrottle: 16,
      /** Lists pad their content by this much so it starts below the expanded hero. */
      contentInsetTop: HERO_COLLAPSE_RANGE,
    }),
    [scrollY, heroGate]
  );

  // Left pane on wide screens: never drives the hero (one gate, one list); it just follows it.
  const leftPaneScrollProps = useMemo(() => ({ onScroll: undefined, scrollEventThrottle: 16 }), []);
  const leftPaneInset = useMemo(
    () =>
      scrollY.interpolate({
        inputRange: [0, HERO_COLLAPSE_RANGE],
        outputRange: [HERO_COLLAPSE_RANGE, 0],
        extrapolate: 'clamp',
      }),
    [scrollY]
  );

  const renderTabContent = (tab: string) => {
    switch (tab) {
      case 'Details':
        return (
          <AnimeDetails
            scrollProps={scrollProps}
            fallbackProvider={detailsProvider && detailsProvider !== 'anilist' ? defaultSourceLabel(detailsProvider) : null}
          />
        );
      case 'Episodes':
        return <EpisodesList scrollProps={scrollProps} />;
      case 'Characters':
        return <CharacterList scrollProps={scrollProps} />;
      case 'Recommendations':
        return <AnimeRecommendation scrollProps={scrollProps} />;
      case 'Reviews':
        return <ReviewsComponent mal_id={details?.malId as number} scrollProps={scrollProps} closeReviewRef={closeReviewRef} />;
      default:
        return null;
    }
  };

  if (loading) {
    return (
      <View className={`flex-1 justify-center items-center ${bg}`}>
        <ActivityIndicator size="large" color={ACCENT.primary} />
        <Text className={`${textSecondary} mt-4`} style={{ fontSize: 15 }}>Loading…</Text>
      </View>
    );
  }

  if (rateLimited) {
    return (
      <View className={`flex-1 justify-center items-center px-6 ${bg}`}>
        <Text className={`${text} text-center`} style={{ fontSize: 15 }}>Rate limited. Retrying in ~{cooldownSecondsLeft ?? 0}s…</Text>
        <ActivityIndicator size="small" color={ACCENT.primary} style={{ marginTop: 16 }} />
      </View>
    );
  }

  if (error) {
    return (
      <View className={`flex-1 justify-center items-center px-6 ${bg}`}>
        <Text className={`${textSecondary} text-center`} style={{ fontSize: 15 }}>{error}</Text>
        <BrandButton
          label="Retry"
          onPress={() => {
            setLoading(true);
            fetchAnimeByMalId(Number(id));
          }}
          className="mt-4"
        />
      </View>
    );
  }

  // Pass the real wide banner only (may be null). The poster fallback is passed
  // separately via coverImageUri so the hero can render it sharply instead of
  // hard-cropping a 2:3 portrait into the landscape backdrop.
  const rawBanner = details?.bannerImage;
  const heroUri = rawBanner?.trim() ? rawBanner : null;

  const title = dt(details?.title, 'Untitled');
  const inWatchlist = watchlistIds.includes(details?.malId ?? 0);

  const buildTabs = () => {
    const tabs: string[] = ['Details'];
    // Unreleased shows often carry placeholder episode counts; there is nothing to list or play.
    if (
      !notYetReleased &&
      ((details?.episodes != null && details.episodes > 0) ||
        details?.status === 'RELEASING' ||
        details?.status === 'FINISHED' ||
        details?.status === 'HIATUS')
    ) {
      tabs.push('Episodes');
    }
    if (details?.reviewCount) {
      tabs.push('Reviews');
    }
    tabs.push('Characters');
    if (details?.recommendationCount) {
      tabs.push('Recommendations');
    }
    return tabs;
  };

  const coverImageUri = details?.coverImage || null;

  const allTabs = buildTabs();
  const tabs = twoPane ? allTabs.filter((t) => t !== 'Details') : allTabs;
  const activeTab = twoPane && selectedTab === 'Details' ? tabs[0] ?? 'Characters' : selectedTab;

  const headerHeightCollapsed = HERO_COLLAPSED_HEIGHT + insets.top;

  return (
    <View className={`flex-1 ${bg}`}>
      {/* Body sits under the *collapsed* header and never moves; its lists pad their content by
          HERO_COLLAPSE_RANGE so the first row clears the expanded hero. */}
      <View
        style={{
          flex: 1,
          marginTop: headerHeightCollapsed + tabBarHeight,
          paddingBottom: insets.bottom,
          ...(twoPane ? { flexDirection: 'row' as const } : null),
        }}
      >
        {twoPane && (
          <Animated.View style={{ width: Math.min(440, Math.round(bp.width * 0.4)), paddingTop: leftPaneInset }}>
            <AnimeDetails scrollProps={leftPaneScrollProps} />
          </Animated.View>
        )}
        <View style={{ flex: 1, minWidth: 0 }}>{renderTabContent(activeTab)}</View>
      </View>

      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 5 }}>
        {selectedAnime && (
          <CollapsibleHero
            scrollY={scrollY}
            heroUri={heroUri}
            title={title}
            averageScore={details?.score ?? undefined}
            episodes={details?.episodes ?? undefined}
            status={details?.status ?? undefined}
            genres={details?.genres ?? []}
            inWatchlist={inWatchlist}
            onBack={handleBack}
            onShare={() => {
              const malId = details?.malId;
              if (!malId) return;
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              // Web without navigator.share rejects; nothing useful to show then.
              Share.share(buildAnimeShare({ title, malId, anilistId: details?.anilistId })).catch(() => {});
            }}
            watchLabel={notYetReleased ? (releaseDate ? `Releases ${releaseDate}` : 'Not yet released') : watchCta.label}
            watchDisabled={notYetReleased}
            watchLoading={!selectedIsCurrent}
            onWatchPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              const malId = details?.malId;
              if (!malId || notYetReleased) return;
              if (inWatchlist) dispatch(setWatchlistStatus({ malId, status: 'watching' }));
              startWatching({
                malId,
                episodeNumber: watchCta.episodeNumber,
                resumeSeconds: watchCta.resumeSeconds,
              });
            }}
            onWatchlistPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              const malId = details?.malId;
              if (!malId) return;
              if (inWatchlist) {
                dispatch(removeFromWatchlist(malId));
              } else {
                setAddCandidate({
                  malId,
                  anilistId: details?.anilistId ?? 0,
                  ...titleFields(details?.title),
                  coverImage: details?.coverImage ?? '',
                });
              }
            }}
            onListsPress={() => {
              const malId = details?.malId;
              if (!malId) return;
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              setListCandidate({
                malId,
                ...(details?.anilistId ? { anilistId: details.anilistId } : {}),
                ...titleFields(details?.title),
                coverImage: details?.coverImage ?? '',
              });
            }}
            inCustomList={inCustomList}
            coverImageUri={coverImageUri}
            isDark={isDark}
            insets={insets}
          />
        )}

        <View style={{ height: TAB_BAR_HEIGHT, overflow: 'hidden' }}>
          <PremiumTabNav tabs={tabs} activeTab={activeTab} onTabPress={handleTabPress} />
        </View>
      </View>
      <WatchlistAddControl candidate={addCandidate} onClose={() => setAddCandidate(null)} />
      <AddToListSheet anime={listCandidate} onClose={() => setListCandidate(null)} />
    </View>
  );
}
