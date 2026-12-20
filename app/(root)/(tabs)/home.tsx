import { useState, useCallback, useMemo } from 'react';
import { View, Text, ScrollView, RefreshControl, type NativeSyntheticEvent, type NativeScrollEvent } from 'react-native';
import { useDiscoveryRecs, useHomeFeed, toLegacyMedia, type MediaSummary } from '@/metadata';
import { useSelector } from 'react-redux';

import getSeasonsDynamic from '@/utils/getSeasonsDynamic';
import AnimeRow from '@/components/anime-row';
import CarouselHeroSection from '@/components/carasoul-hero';
import ContinueWatchingRow from '@/components/continue-watching-row';
import ErrorMessage from '@/components/error-message';
import SourceHealthBanner from '@/components/source-health-banner';
import { defaultSourceLabel } from '@/cache/source/sourceHealthView';
import { HeroSkeleton, ShelfRowSkeleton } from '@/components/ui/skeleton';
import { EdgeToEdgeScreen } from '@/components/screen-container';
import { OverlayHeader } from '@/components/overlay-header';
import { useEdgeToEdgeInsets } from '@/hooks/useEdgeToEdgeInsets';
import { useThemeColors } from '@/hooks/useThemeColors';
import { RootState } from '@/state/store';
import { ACCENT } from '@/constants/colors';

function errorMessage(err: unknown): string {
  const status = (err as { response?: { status?: number } })?.response?.status;
  return status === 429
    ? 'Too many requests. Please wait a moment and pull to retry.'
    : (err as Error)?.message ?? 'Failed to load anime. Pull to retry.';
}

export default function HomeScreen() {
  const { bg } = useThemeColors();
  const [refreshing, setRefreshing] = useState(false);
  const [heroInView, setHeroInView] = useState(true);
  const onHomeScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    // Continue Watching + hero sit within the first ~480px; past that the carousel is off-screen.
    const visible = e.nativeEvent.contentOffset.y < 480;
    setHeroInView((prev) => (prev === visible ? prev : visible));
  }, []);

  // Hidden watchlist titles are private: never surface them as a Home recommendation source.
  const firstContinue = useSelector((state: RootState) =>
    state.continueWatching.entries.find(
      (e) => !state.watchlist.items.some((w) => w.malId === e.malId && w.hidden)
    )
  );
  const firstWatchlist = useSelector((state: RootState) => state.watchlist.items.find((i) => !i.hidden));
  const discoverySourceMalId = firstContinue?.malId ?? firstWatchlist?.malId ?? null;

  const seasons = useMemo(() => getSeasonsDynamic(), []);
  // Provider-neutral feed (AniList, or a reduced MAL feed while AniList is unavailable).
  const home = useHomeFeed(seasons);
  const recs = useDiscoveryRecs(discoverySourceMalId);

  // Row / hero components still take the AniList-shaped card record.
  const legacy = (list: MediaSummary[] | undefined) => (list ?? []).map(toLegacyMedia);
  const d = home.feed;
  const trendingAnime = useMemo(() => legacy(d?.trending), [d]);
  const seasonAnime = useMemo(() => legacy(d?.season), [d]);
  const nextSeasonAnime = useMemo(() => legacy(d?.nextSeason), [d]);
  const popularAnime = useMemo(() => legacy(d?.popular), [d]);
  const topAnime = useMemo(() => legacy(d?.top), [d]);
  const discoveryRecs = useMemo(() => legacy(recs), [recs]);

  const loading = home.isLoading && !d;
  const error = home.error ? errorMessage(home.error) : null;

  const { refresh, retry: retryFeed } = home;
  const refreshFeed = useCallback(async () => {
    setRefreshing(true);
    try {
      // Pull-to-refresh: forced refetch (guarded to once per 60 s per key).
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }, [refresh]);

  const { tabBarHeight, overlayHeaderHeight } = useEdgeToEdgeInsets();

  const content = loading && !error ? (
    <ScrollView
      className={bg}
      contentContainerStyle={{ paddingTop: 0, paddingBottom: tabBarHeight + 32 }}
    >
      <View>
        <HeroSkeleton />
      </View>
      <ShelfRowSkeleton count={5} />
      <ShelfRowSkeleton count={5} />
      <ShelfRowSkeleton count={5} />
    </ScrollView>
  ) : error && !seasonAnime.length ? (
    <View className={`flex-1 justify-center p-4 ${bg}`}>
      <ErrorMessage message={error} onRetry={retryFeed} />
    </View>
  ) : (
    <ScrollView
      onScroll={onHomeScroll}
      scrollEventThrottle={100}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={refreshFeed}
          colors={[ACCENT.primary]}
          tintColor={ACCENT.primary}
        />
      }
      contentContainerStyle={{ paddingTop: 0, paddingBottom: tabBarHeight + 24 }}
      className={bg}
    >
      <View>
        {error ? (
          <View className="px-4 pt-3 pb-1">
            <ErrorMessage message={error} onRetry={retryFeed} />
          </View>
        ) : null}
        <ContinueWatchingRow topInset={overlayHeaderHeight} />
        <CarouselHeroSection
          inView={heroInView}
          trendingAnime={
            discoveryRecs.length > 0 ? discoveryRecs : nextSeasonAnime
          }
        />
        <SourceHealthBanner
          fallbackProvider={home.provider && home.provider !== 'anilist' ? defaultSourceLabel(home.provider) : null}
          style={{ marginHorizontal: 16, marginTop: 8 }}
        />
        <AnimeRow title="Trending" data={trendingAnime} />
        <AnimeRow title="This Season" data={seasonAnime} />
        <AnimeRow title="Upcoming" data={nextSeasonAnime} />
        <AnimeRow title="Popular" data={popularAnime} />
        <AnimeRow title="Top" data={topAnime} />
      </View>
    </ScrollView>
  );

  return (
    <EdgeToEdgeScreen
      style={{ flex: 1 }}
      overlay={<OverlayHeader />}
      topScrim
    >
      {content}
    </EdgeToEdgeScreen>
  );
}
