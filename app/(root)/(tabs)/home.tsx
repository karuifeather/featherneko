import { useState, useCallback, useMemo } from 'react';
import { View, Text, ScrollView, RefreshControl, type NativeSyntheticEvent, type NativeScrollEvent } from 'react-native';
import { anilistGraphql } from '@/cache/anilistGraphql';
import { setAnimeMediaMany } from '@/cache/animeMediaCache';
import { useCachedQuery, FORCED_REFETCH_WINDOW_MS } from '@/cache/query';
import { peek } from '@/cache/cacheService';
import { useSelector } from 'react-redux';

import getSeasonsDynamic from '@/utils/getSeasonsDynamic';
import AnimeRow from '@/components/anime-row';
import CarouselHeroSection from '@/components/carasoul-hero';
import ContinueWatchingRow from '@/components/continue-watching-row';
import ErrorMessage from '@/components/error-message';
import { HeroSkeleton, ShelfRowSkeleton } from '@/components/ui/skeleton';
import { EdgeToEdgeScreen } from '@/components/screen-container';
import { OverlayHeader } from '@/components/overlay-header';
import { useEdgeToEdgeInsets } from '@/hooks/useEdgeToEdgeInsets';
import { useThemeColors } from '@/hooks/useThemeColors';
import { RootState } from '@/state/store';
import { ACCENT } from '@/constants/colors';

const query = `query (
  $season: MediaSeason
  $seasonYear: Int
  $nextSeason: MediaSeason
  $nextYear: Int
) {
  trending: Page(page: 1, perPage: 12) {
    media(sort: TRENDING_DESC, type: ANIME, isAdult: false) {
      ...media
    }
  }
  season: Page(page: 1, perPage: 12) {
    media(
      season: $season
      seasonYear: $seasonYear
      sort: POPULARITY_DESC
      type: ANIME
      isAdult: false
    ) {
      ...media
    }
  }
  nextSeason: Page(page: 1, perPage: 12) {
    media(
      season: $nextSeason
      seasonYear: $nextYear
      sort: POPULARITY_DESC
      type: ANIME
      isAdult: false
    ) {
      ...media
    }
  }
  popular: Page(page: 1, perPage: 12) {
    media(sort: POPULARITY_DESC, type: ANIME, isAdult: false) {
      ...media
    }
  }
  top: Page(page: 1, perPage: 10) {
    media(sort: SCORE_DESC, type: ANIME, isAdult: false) {
      ...media
    }
  }
}

fragment media on Media {
  id
  idMal
  title {
    romaji
    english
  }
  coverImage {
    large
  }
  bannerImage
  description
  averageScore
  episodes
  format
  status
  nextAiringEpisode {
    episode
    airingAt
  }
}
`;

const discoveryQuery = `
  query ($malId: Int) {
    Page {
      media(idMal: $malId, type: ANIME) {
        recommendations(perPage: 10) {
          nodes {
            mediaRecommendation {
              id
              idMal
              title { romaji english }
              coverImage { large }
              bannerImage
              description
            }
          }
        }
      }
    }
  }
`;

interface AniListFeedResponse {
  data: {
    trending: { media: any[] };
    season: { media: any[] };
    nextSeason: { media: any[] };
    popular: { media: any[] };
    top: { media: any[] };
  };
}

interface AniListDiscoveryResponse {
  data?: {
    Page?: {
      media?: {
        recommendations?: { nodes?: { mediaRecommendation?: { idMal?: number | null } | null }[] };
      }[];
    };
  };
}

type HomeFeedPayload = {
  trending: any[];
  season: any[];
  nextSeason: any[];
  popular: any[];
  top: any[];
};

function errorMessage(err: unknown): string {
  const status = (err as { response?: { status?: number } })?.response?.status;
  return status === 429
    ? 'Too many requests. Please wait a moment and pull to retry.'
    : (err as Error)?.message ?? 'Failed to load anime. Pull to retry.';
}

const isFeedPayload = (p: HomeFeedPayload | null | undefined) => !!p && Array.isArray(p.trending);

/** Network fetch for the feed; also batch-writes every media entity (one index flush). */
async function fetchHomeFeed(variables: Record<string, unknown>): Promise<HomeFeedPayload> {
  const res = await anilistGraphql<AniListFeedResponse>(query, variables, 'ANILIST_FEED');
  const payload: HomeFeedPayload = {
    trending: res.data.trending.media,
    season: res.data.season.media,
    nextSeason: res.data.nextSeason.media,
    popular: res.data.popular.media,
    top: res.data.top.media,
  };
  const items: { malId: number; media: any }[] = [];
  for (const list of [payload.trending, payload.season, payload.nextSeason, payload.popular, payload.top]) {
    if (!Array.isArray(list)) continue;
    for (const m of list) {
      const malId = m?.idMal ?? m?.id;
      if (malId != null && typeof m === 'object') items.push({ malId, media: m });
    }
  }
  await setAnimeMediaMany(items).catch(() => {});
  return payload;
}

async function fetchDiscoveryRecs(malId: number): Promise<any[]> {
  const res = await anilistGraphql<AniListDiscoveryResponse>(discoveryQuery, { malId }, 'ANILIST_DISCOVERY_RECS');
  const nodes = res?.data?.Page?.media?.[0]?.recommendations?.nodes ?? [];
  return nodes.map((n) => n?.mediaRecommendation).filter((m) => m?.idMal);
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
  const feedKey = `home:${seasons.season}:${seasons.seasonYear}`;
  const feed = useCachedQuery<HomeFeedPayload>(
    'ANILIST_FEED',
    feedKey,
    () => fetchHomeFeed(seasons),
    null,
    { validate: isFeedPayload }
  );
  const recs = useCachedQuery<any[]>(
    'ANILIST_DISCOVERY_RECS',
    discoverySourceMalId ? String(discoverySourceMalId) : null,
    () => fetchDiscoveryRecs(discoverySourceMalId as number)
  );

  const d = feed.data;
  const trendingAnime = d?.trending ?? [];
  const seasonAnime = d?.season ?? [];
  const nextSeasonAnime = d?.nextSeason ?? [];
  const popularAnime = d?.popular ?? [];
  const topAnime = d?.top ?? [];
  const discoveryRecs = recs.data ?? [];

  const loading = feed.isLoading && !d;
  const error = feed.error ? errorMessage(feed.error) : null;

  const refreshFeed = useCallback(async () => {
    setRefreshing(true);
    try {
      // Pull-to-refresh: forced refetch (guarded to once per 60 s per key). Data that was
      // just fetched is already fresh, so skip forcing and make no request.
      const p = peek('ANILIST_FEED', feedKey);
      const justFetched = p?.meta && Date.now() - p.meta.fetchedAt < FORCED_REFETCH_WINDOW_MS;
      await feed.refetch(!justFetched);
    } finally {
      setRefreshing(false);
    }
  }, [feed.refetch, feedKey]);

  const retryFeed = useCallback(() => {
    feed.refetch(false);
  }, [feed.refetch]);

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
