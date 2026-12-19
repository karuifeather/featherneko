/**
 * Kitsu episode pages through the cache layer.
 *
 * - One page = 10 episodes, key `${malId}_${page}` in KITSU_EPISODES_PAGE (shared by the
 *   episodes list, the watch screen and the player's next-episode / resume lookups).
 * - Fetched with fetchConditional (ETag -> 304 refreshes the TTL without a body).
 * - Expiry: finished series are immutable (policy, via ctx); non-frontier pages of an airing
 *   series are long-lived; the FRONTIER page of an airing series is valid until the series'
 *   next airingAt (+grace), since a new episode cannot exist before it, then revalidated
 *   with the ETag. Without airing info the frontier falls back to its 6 h policy TTL.
 * - Pages are normalised into the episode entity store as a side effect of every fetch.
 */

import { fetchConditional, fetched, type FetcherResult } from '@/cache/net';
import { expiryAfterAiring, MS } from '@/cache/policies';
import {
  cachedQueryResult,
  getCachedAny,
  type CachedQueryResultWithRevalidation,
} from '@/cache/query/cachedQuery';
import type { QueryFetcher } from '@/cache/query/types';
import type { CacheContext, ExpiryFrom } from '@/cache/types';
import { getEpisodePageCacheContext } from '@/cache/utils/frontierPage';
import { buildPageFromEntities } from '@/cache/utils/episodeEntityToPage';
import { getEpisodeEntities, mergeEpisodeEntity } from '@/entities/episodeEntityStore';
import type { Episode, EpisodesResponse } from '@/types';

export const EPISODES_PAGE_NS = 'KITSU_EPISODES_PAGE';
export const EPISODES_PER_PAGE = 10;

export interface EpisodePagePayload {
  episodes: Episode[];
  totalEpisodesCount: number;
  totalTabs: number;
}

export interface EpisodeAnimeInfo {
  status?: string | null;
  /** AniList nextAiringEpisode.airingAt (unix seconds) of the series, if airing. */
  nextAiringAt?: number | null;
}

export const episodePageKey = (malId: number, page: number) => `${malId}_${page}`;
export const episodePageOf = (episodeNumber: number) => Math.max(1, Math.ceil(episodeNumber / EPISODES_PER_PAGE));

export function isEpisodePagePayload(v: unknown): v is EpisodePagePayload {
  return !!v && typeof v === 'object' && Array.isArray((v as EpisodePagePayload).episodes);
}

/** Context for the policy engine (finished -> immutable / long; airing -> airing TTLs). */
export function episodePageContext(info: EpisodeAnimeInfo): CacheContext {
  return { animeStatus: info.status ?? undefined };
}

/** Data-driven expiry for the frontier page of an airing series. */
export function episodePageExpiryFor(
  malId: number,
  page: number,
  info: EpisodeAnimeInfo
): ExpiryFrom<EpisodePagePayload> {
  return (data, _ctx, nowMs) => {
    const { isFrontier } = getEpisodePageCacheContext(
      malId,
      page,
      EPISODES_PER_PAGE,
      data?.totalEpisodesCount ?? 0,
      info.status ?? undefined
    );
    if (!isFrontier) return null; // finished -> immutable, older pages -> airing TTL (long)
    const byAiring = expiryAfterAiring(info.nextAiringAt, nowMs, 7 * MS.day);
    if (byAiring) return { ...byAiring, hardExpiresAt: nowMs + 30 * MS.day };
    return { softExpiresAt: nowMs + 6 * MS.hour, hardExpiresAt: nowMs + 30 * MS.day };
  };
}

/** Kitsu episodes endpoint URL for a page. */
export function kitsuEpisodesUrl(kitsuId: string | number, page: number): string {
  const offset = (page - 1) * EPISODES_PER_PAGE;
  return `https://kitsu.io/api/edge/episodes?filter[mediaType]=Anime&filter[media_id]=${kitsuId}&sort=number&page[limit]=${EPISODES_PER_PAGE}&page[offset]=${offset}`;
}

/** Persist a page's episodes into the entity store (sequential, like the original). */
export async function normalizeEpisodesToEntities(malId: number, episodes: Episode[]): Promise<void> {
  for (const ep of episodes) {
    const num = ep?.attributes?.number;
    if (num == null) continue;
    await mergeEpisodeEntity(malId, num, {
      kitsuId: ep.id,
      thumbnail: ep.attributes?.thumbnail?.original,
      canonicalTitle: ep.attributes?.canonicalTitle,
      synopsis: ep.attributes?.synopsis,
      description: ep.attributes?.description,
      airdate: ep.attributes?.airdate,
      length: ep.attributes?.length,
    });
  }
}

/** Conditional fetcher for one page (ETag / 304 aware). */
export function episodePageFetcher(
  malId: number,
  kitsuId: string | number,
  page: number,
  priority: 'foreground' | 'background' = 'foreground'
): QueryFetcher<EpisodePagePayload> {
  return async (prev) => {
    const r = (await fetchConditional<EpisodesResponse>(
      kitsuEpisodesUrl(kitsuId, page),
      { source: 'kitsu', priority, namespace: EPISODES_PAGE_NS },
      prev
    )) as FetcherResult<EpisodesResponse>;
    if (!('data' in r)) return r; // 304: keep the cached page, refresh its TTL
    const count = r.data.meta?.count ?? 0;
    const data = r.data.data ?? [];
    const payload: EpisodePagePayload = {
      episodes: data,
      totalEpisodesCount: count,
      totalTabs: Math.ceil(count / EPISODES_PER_PAGE) || 1,
    };
    await normalizeEpisodesToEntities(malId, data);
    return fetched(payload, r.validator);
  };
}

/** cachedQuery for one episode page (fresh: 0 requests; stale: background; miss: blocking). */
export function queryEpisodePage(
  malId: number,
  kitsuId: string | number,
  page: number,
  info: EpisodeAnimeInfo,
  opts: { force?: boolean; priority?: 'foreground' | 'background' } = {}
): Promise<CachedQueryResultWithRevalidation<EpisodePagePayload>> {
  return cachedQueryResult<EpisodePagePayload>(
    EPISODES_PAGE_NS,
    episodePageKey(malId, page),
    episodePageFetcher(malId, kitsuId, page, opts.priority),
    episodePageContext(info),
    {
      force: opts.force,
      expiryFrom: episodePageExpiryFor(malId, page, info),
      validate: (d) => isEpisodePagePayload(d) && d.episodes.length > 0,
    }
  );
}

function findEpisode(episodes: Episode[] | undefined, episodeNumber: number): Episode | null {
  return episodes?.find((e) => e?.attributes?.number === episodeNumber) ?? null;
}

/** Episode from a cached page (any age) or the entity store; never touches the network. */
export async function getEpisodeFromLocal(malId: number, episodeNumber: number): Promise<Episode | null> {
  const page = episodePageOf(episodeNumber);
  const cached = await getCachedAny<EpisodePagePayload>(EPISODES_PAGE_NS, episodePageKey(malId, page));
  if (isEpisodePagePayload(cached.data)) {
    const ep = findEpisode(cached.data.episodes, episodeNumber);
    if (ep) return ep;
  }
  const entities = await getEpisodeEntities(malId);
  const fromEntities = buildPageFromEntities(entities, page, EPISODES_PER_PAGE);
  return findEpisode(fromEntities?.episodes, episodeNumber);
}

/**
 * One episode by number: cached page / entity store first (no request, and no Kitsu id
 * needed), otherwise the cached page query (conditional, source-health aware). `resolveKitsuId`
 * is only called when the network is needed.
 */
export async function getEpisodeByNumber(args: {
  malId: number;
  episodeNumber: number;
  info: EpisodeAnimeInfo;
  resolveKitsuId: () => Promise<string | number | null | undefined>;
  priority?: 'foreground' | 'background';
}): Promise<Episode | null> {
  const { malId, episodeNumber, info, resolveKitsuId, priority } = args;
  const local = await getEpisodeFromLocal(malId, episodeNumber);
  if (local) return local;
  const kitsuId = await resolveKitsuId();
  if (kitsuId == null) return null;
  const page = episodePageOf(episodeNumber);
  const r = await queryEpisodePage(malId, kitsuId, page, info, { priority });
  const direct = isEpisodePagePayload(r.data) ? findEpisode(r.data.episodes, episodeNumber) : null;
  if (direct) return direct;
  if (r.revalidation) {
    // Stale page without the episode: wait for the refresh, then look again.
    await r.revalidation;
    return getEpisodeFromLocal(malId, episodeNumber);
  }
  return null;
}
