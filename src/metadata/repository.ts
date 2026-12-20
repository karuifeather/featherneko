/**
 * Metadata repository: what screens call for anime metadata. AniList is primary; when it is
 * unavailable (circuit open, timeouts, 5xx, 429, no record) and nothing usable is cached, Jikan
 * and then Kitsu (both keyed by MAL id) provide a degraded record so the screen still renders.
 *
 * Fallback records are cached briefly in memory only (METADATA_FALLBACK) and are never written
 * into AniList namespaces, so the immutable AniList stable segment can't be pinned to degraded
 * data. Details fallbacks are flagged `partial` so the screen keeps retrying AniList quietly.
 */

import { cachedQuery } from "@/cache/query";
import { classifyNetError } from "@/cache/net/netErrors";
import { normalizeSearchKey } from "@/cache/utils/discoveryKeys";
import {
  fromAnilistDetails,
  loadAnilistDetails,
  type AnilistMediaLike,
  readCachedAnilistDetails,
  searchAnilist,
  type AnilistDetailsResult,
} from "./anilistAdapter";
import { resolveAnilistIdFromMal } from "./anilistIdResolver";
import { jikanAnimeDetails, jikanHomeFeed, jikanSearch } from "./jikanAdapter";
import { kitsuAnimeDetails, kitsuSearch } from "./kitsuAdapter";
import type {
  HomeFeed,
  MediaDetails,
  MediaSummary,
  MetadataResult,
  SearchFilters,
} from "./types";

export const FALLBACK_NS = "METADATA_FALLBACK";
export const FALLBACK_HOME_KEY = "home:jikan";
/** How long a fallback Details load waits for the MAL -> AniList id lookup. */
export const ANILIST_ID_WAIT_MS = 2500;

/** `p`, or null once `ms` passes first (the timer is cleared either way). */
function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/** Any failure except a cancellation is worth a fallback attempt. */
export function shouldFallback(err: unknown): boolean {
  return classifyNetError(err).kind !== "canceled";
}

/** First provider that yields a non-null value; rethrows `primaryError` if none does. */
async function firstOf<T>(
  primaryError: unknown,
  attempts: (() => Promise<T | null>)[],
  usable: (v: T) => boolean = () => true,
): Promise<T> {
  for (const attempt of attempts) {
    try {
      const v = await attempt();
      if (v != null && usable(v)) return v;
    } catch {
      // try the next provider
    }
  }
  throw primaryError;
}

// ---------------------------------------------------------------------------------------------
// Legacy shape bridge
// ---------------------------------------------------------------------------------------------

/**
 * AniList-shaped record. Deliberately loose: each child component declares its own local subset
 * of the AniList media type. Goes away as those components move to MediaSummary.
 */
export type LegacyMedia = any;

/**
 * The AniList-shaped record child components and the selected-anime context still consume
 * (AnimeRow, hero carousel, AnimeDetails, the player). Screens hand these over at the boundary.
 */
export function toLegacyMedia(m: MediaSummary | MediaDetails): LegacyMedia {
  const d = m as Partial<MediaDetails>;
  return {
    id: m.anilistId ?? undefined,
    idMal: m.malId,
    title: {
      english: m.title.english,
      romaji: m.title.romaji,
      native: m.title.native,
    },
    synonyms: m.synonyms,
    coverImage: { large: m.coverImage ?? "" },
    bannerImage: m.bannerImage,
    description: m.description,
    averageScore: m.score,
    popularity: m.popularity,
    episodes: m.episodes,
    format: m.format,
    status: m.status,
    seasonYear: m.seasonYear,
    genres: m.genres,
    nextAiringEpisode: m.nextAiring,
    ...(d.startDate !== undefined
      ? { startDate: d.startDate, endDate: d.endDate ?? null }
      : {}),
    ...(d.reviewCount != null
      ? { reviews: { pageInfo: { total: d.reviewCount } } }
      : {}),
    ...(d.recommendationCount != null
      ? { recommendations: { pageInfo: { total: d.recommendationCount } } }
      : {}),
    metadataProvider: m.provider,
  };
}

// ---------------------------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------------------------

export async function searchAnime(
  query: string,
  filters: SearchFilters = {},
): Promise<MetadataResult<MediaSummary[]>> {
  try {
    return { data: await searchAnilist(query, filters), provider: "anilist" };
  } catch (err) {
    if (!shouldFallback(err)) throw err;
    const key = `search:${normalizeSearchKey(query, filters)}`;
    const hasFilters = Object.values(filters).some(
      (v) => v != null && v !== "",
    );
    const data = await firstOf<MetadataResult<MediaSummary[]>>(err, [
      async () => {
        const r = await cachedQuery<MediaSummary[]>(
          FALLBACK_NS,
          `${key}:jikan`,
          () => jikanSearch(query, filters),
        );
        return r ? { data: r, provider: "jikan" } : null;
      },
      // Kitsu text search can't apply the filters: only for plain queries.
      async () => {
        if (hasFilters || !query.trim()) return null;
        const r = await cachedQuery<MediaSummary[]>(
          FALLBACK_NS,
          `${key}:kitsu`,
          () => kitsuSearch(query),
        );
        return r ? { data: r, provider: "kitsu" } : null;
      },
    ]);
    return data;
  }
}

// ---------------------------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------------------------

export interface DetailsResult extends MetadataResult<MediaDetails> {
  /** AniList-shaped record for the selected-anime context and child components. */
  legacy: LegacyMedia;
}

const fromAnilist = (r: AnilistDetailsResult): DetailsResult => ({
  data: r.details,
  legacy: r.legacy,
  provider: "anilist",
});

async function fallbackDetails(malId: number): Promise<MediaDetails | null> {
  return firstOf<MediaDetails | null>(null, [
    () =>
      cachedQuery<MediaDetails>(
        FALLBACK_NS,
        `details:${malId}:jikan`,
        async () => {
          const d = await jikanAnimeDetails(malId);
          if (!d) throw new Error("No Jikan record");
          return d;
        },
      ),
    () =>
      cachedQuery<MediaDetails>(
        FALLBACK_NS,
        `details:${malId}:kitsu`,
        async () => {
          const d = await kitsuAnimeDetails(malId);
          if (!d) throw new Error("No Kitsu record");
          return d;
        },
      ),
  ]).catch(() => null);
}

/**
 * Details for a MAL id: cached AniList record first (any age), else one AniList request, else a
 * Jikan / Kitsu fallback (partial). Rethrows the AniList error when no provider has the show.
 */
export async function loadDetails(
  malId: number,
  opts: { onPartial?: (r: DetailsResult) => void } = {},
): Promise<DetailsResult | null> {
  let partialShown = false;
  try {
    const r = await loadAnilistDetails(malId, {
      onPartial: opts.onPartial
        ? (p) => {
            partialShown = true;
            opts.onPartial?.(fromAnilist(p));
          }
        : undefined,
    });
    if (r) return fromAnilist(r);
    throw new Error("No anime data");
  } catch (err) {
    // A cached AniList record (from Home / Discover) is already on screen: keep it, the caller
    // retries the details-only fields. Fallbacks are for when there is nothing to show.
    if (partialShown || !shouldFallback(err)) throw err;
    // Direct streaming resolves by AniList id: map it from the MAL id (cached mappings, ani.zip,
    // Kitsu) alongside the fallback. A slow lookup doesn't hold the screen; it keeps running,
    // persists its answer and the player resolves again from that.
    const anilistId = resolveAnilistIdFromMal(malId).catch(() => null);
    const d = await fallbackDetails(malId);
    if (!d) throw err;
    const details: MediaDetails = {
      ...d,
      anilistId:
        d.anilistId ?? (await within(anilistId, ANILIST_ID_WAIT_MS)) ?? null,
    };
    return {
      data: details,
      legacy: toLegacyMedia(details),
      provider: details.provider,
    };
  }
}

/**
 * The neutral view of whatever record the selected-anime context holds (AniList-shaped: the
 * AniList record itself, or a fallback via toLegacyMedia). Lets screens read the context without
 * knowing its schema.
 */
export function detailsFromLegacy(legacy: unknown): MediaDetails | null {
  const d = fromAnilistDetails(legacy as AnilistMediaLike);
  if (!d) return null;
  const provider = (legacy as { metadataProvider?: MediaDetails["provider"] })
    .metadataProvider;
  return provider && provider !== "anilist"
    ? { ...d, provider, partial: true }
    : d;
}

/** Cached AniList details only, no request (e.g. focus re-sync, subscription reloads). */
export async function readCachedDetails(
  malId: number,
): Promise<DetailsResult | null> {
  const r = await readCachedAnilistDetails(malId);
  return r ? fromAnilist(r) : null;
}

// ---------------------------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------------------------

/** Reduced Home feed from MAL lists while AniList is unavailable (memory cached, short). */
export async function loadFallbackHomeFeed(): Promise<HomeFeed | null> {
  return cachedQuery<HomeFeed>(FALLBACK_NS, FALLBACK_HOME_KEY, jikanHomeFeed);
}
