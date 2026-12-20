/**
 * React hooks over the metadata repository for list screens (Home, Search suggestions).
 * Instant cached render + SWR through useCachedQuery; a fallback provider kicks in only when the
 * primary query failed with nothing cached.
 */

import { useCallback, useMemo } from "react";
import { useCachedQuery, FORCED_REFETCH_WINDOW_MS } from "@/cache/query";
import { peek } from "@/cache/cacheService";
import {
  ANILIST_DISCOVERY_NS,
  ANILIST_FEED_NS,
  ANILIST_TRENDING_NS,
  TRENDING_KEY,
  fetchAnilistDiscoveryRecs,
  fetchAnilistHomeFeed,
  fetchAnilistTrending,
  homeFeedKey,
  isAnilistFeedPayload,
  mapAnilistHomeFeed,
  mapAnilistList,
  type AnilistHomeFeedRaw,
  type AnilistMediaLike,
} from "./anilistAdapter";
import { FALLBACK_HOME_KEY, FALLBACK_NS, shouldFallback } from "./repository";
import { jikanHomeFeed } from "./jikanAdapter";
import type { HomeFeed, MediaSummary, MetadataProviderId } from "./types";

export interface HomeFeedState {
  feed: HomeFeed | null;
  provider: MetadataProviderId | null;
  isLoading: boolean;
  /** Primary error, only when nothing (not even a fallback) could be shown. */
  error: unknown;
  /** Pull-to-refresh: forced refetch unless the data was just fetched. */
  refresh: () => Promise<void>;
  retry: () => void;
}

export function useHomeFeed(seasons: {
  season: string;
  seasonYear: number;
  nextSeason?: string;
  nextYear?: number;
}): HomeFeedState {
  const key = homeFeedKey(seasons);
  const primary = useCachedQuery<AnilistHomeFeedRaw>(
    ANILIST_FEED_NS,
    key,
    () => fetchAnilistHomeFeed(seasons),
    null,
    { validate: isAnilistFeedPayload },
  );
  const needFallback =
    !primary.data && primary.error != null && shouldFallback(primary.error);
  // The hook is the read-through for this key: fetch directly (a nested cachedQuery on the same
  // namespace/key would coalesce onto this very request and never settle).
  const fallback = useCachedQuery<HomeFeed>(
    FALLBACK_NS,
    needFallback ? FALLBACK_HOME_KEY : null,
    jikanHomeFeed,
  );

  const mapped = useMemo(
    () => (primary.data ? mapAnilistHomeFeed(primary.data) : null),
    [primary.data],
  );
  const feed = mapped ?? (needFallback ? fallback.data : null);
  const provider: MetadataProviderId | null = mapped
    ? "anilist"
    : feed
      ? "jikan"
      : null;

  const { refetch } = primary;
  const refresh = useCallback(async () => {
    // Data that was just fetched is already fresh: skip forcing and make no request.
    const p = peek(ANILIST_FEED_NS, key);
    const justFetched =
      p?.meta && Date.now() - p.meta.fetchedAt < FORCED_REFETCH_WINDOW_MS;
    await refetch(!justFetched);
  }, [refetch, key]);
  const retry = useCallback(() => {
    void refetch(false);
  }, [refetch]);

  return {
    feed,
    provider,
    isLoading:
      (primary.isLoading && !feed) ||
      (needFallback && fallback.isLoading && !feed),
    error: feed ? null : primary.error,
    refresh,
    retry,
  };
}

/** "Because you watched X" recommendations (AniList only; Home falls back to Upcoming). */
export function useDiscoveryRecs(malId: number | null): MediaSummary[] {
  const recs = useCachedQuery<AnilistMediaLike[]>(
    ANILIST_DISCOVERY_NS,
    malId ? String(malId) : null,
    () => fetchAnilistDiscoveryRecs(malId as number),
  );
  return useMemo(() => mapAnilistList(recs.data), [recs.data]);
}

/** Trending titles for the Search screen's empty state. */
export function useTrendingSuggestions(): MediaSummary[] {
  const q = useCachedQuery<AnilistMediaLike[]>(
    ANILIST_TRENDING_NS,
    TRENDING_KEY,
    fetchAnilistTrending,
  );
  return useMemo(() => mapAnilistList(q.data), [q.data]);
}
