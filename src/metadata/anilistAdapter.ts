/**
 * AniList adapter: the only place the main screens' AniList GraphQL documents and response shapes
 * live. Maps AniList media into the provider-neutral model (types.ts).
 *
 * Cache layout is unchanged from when the screens issued these queries themselves (same
 * namespaces, keys and stored payloads), so existing caches keep serving: persistent namespaces
 * store the raw AniList payload and are mapped on read.
 */

import { anilistGraphql } from "@/cache/anilistGraphql";
import { setAnimeMediaMany } from "@/cache/animeMediaCache";
import { getAnimeMedia } from "@/cache";
import { cachedQuery } from "@/cache/query";
import { normalizeSearchKey } from "@/cache/utils/discoveryKeys";
import { loadAnimeDetails } from "@/entities/animeDetails";
import { buildSearchVariables } from "@/utils/animeUi";
import type {
  HomeFeed,
  MediaDetails,
  MediaSummary,
  SearchFilters,
} from "./types";

// ---------------------------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------------------------

/** Loose AniList media shape (any subset of fields a query asked for). */
export interface AnilistMediaLike {
  id?: number | null;
  idMal?: number | null;
  title?: {
    english?: string | null;
    romaji?: string | null;
    native?: string | null;
  } | null;
  synonyms?: (string | null)[] | null;
  coverImage?: { large?: string | null } | null;
  bannerImage?: string | null;
  description?: string | null;
  averageScore?: number | null;
  popularity?: number | null;
  episodes?: number | null;
  format?: string | null;
  status?: string | null;
  seasonYear?: number | null;
  startDate?: {
    year?: number | null;
    month?: number | null;
    day?: number | null;
  } | null;
  endDate?: {
    year?: number | null;
    month?: number | null;
    day?: number | null;
  } | null;
  genres?: (string | null)[] | null;
  nextAiringEpisode?: {
    episode?: number | null;
    airingAt?: number | null;
  } | null;
  reviews?: { pageInfo?: { total?: number | null } | null } | null;
  recommendations?: { pageInfo?: { total?: number | null } | null } | null;
}

const date = (d: AnilistMediaLike["startDate"]) =>
  d && (d.year != null || d.month != null || d.day != null)
    ? { year: d.year ?? null, month: d.month ?? null, day: d.day ?? null }
    : null;

/** AniList media -> summary. Records without a MAL id are dropped (the app is keyed by MAL id). */
export function fromAnilistMedia(
  m: AnilistMediaLike | null | undefined,
): MediaSummary | null {
  if (!m || m.idMal == null) return null;
  const next = m.nextAiringEpisode;
  return {
    malId: m.idMal,
    anilistId: m.id ?? null,
    title: {
      english: m.title?.english ?? null,
      romaji: m.title?.romaji ?? null,
      native: m.title?.native ?? null,
    },
    synonyms: (m.synonyms ?? []).filter((s): s is string => !!s),
    coverImage: m.coverImage?.large ?? null,
    bannerImage: m.bannerImage ?? null,
    description: m.description ?? null,
    score: m.averageScore ?? null,
    popularity: m.popularity ?? null,
    episodes: m.episodes ?? null,
    format: m.format ?? null,
    status: m.status ?? null,
    seasonYear: m.seasonYear ?? m.startDate?.year ?? null,
    genres: (m.genres ?? []).filter((g): g is string => !!g),
    nextAiring:
      next?.episode != null && next.airingAt != null
        ? { episode: next.episode, airingAt: next.airingAt }
        : null,
    provider: "anilist",
  };
}

export function fromAnilistDetails(
  m: AnilistMediaLike | null | undefined,
): MediaDetails | null {
  const base = fromAnilistMedia(m);
  if (!base || !m) return null;
  return {
    ...base,
    startDate: date(m.startDate),
    endDate: date(m.endDate),
    partial:
      m.reviews?.pageInfo?.total == null ||
      m.recommendations?.pageInfo?.total == null,
    reviewCount: m.reviews?.pageInfo?.total ?? null,
    recommendationCount: m.recommendations?.pageInfo?.total ?? null,
  };
}

const mapList = (list: unknown): MediaSummary[] =>
  Array.isArray(list)
    ? list
        .map((m) => fromAnilistMedia(m as AnilistMediaLike))
        .filter((m): m is MediaSummary => m != null)
    : [];

// ---------------------------------------------------------------------------------------------
// Home feed
// ---------------------------------------------------------------------------------------------

export const HOME_FEED_QUERY = `query (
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

/** Stored payload of ANILIST_FEED (raw AniList media lists). */
export interface AnilistHomeFeedRaw {
  trending: AnilistMediaLike[];
  season: AnilistMediaLike[];
  nextSeason: AnilistMediaLike[];
  popular: AnilistMediaLike[];
  top: AnilistMediaLike[];
}

export const ANILIST_FEED_NS = "ANILIST_FEED";
export const homeFeedKey = (s: { season: string; seasonYear: number }) =>
  `home:${s.season}:${s.seasonYear}`;
export const isAnilistFeedPayload = (
  p: AnilistHomeFeedRaw | null | undefined,
) => !!p && Array.isArray(p.trending);

/** Network fetch for the feed; also batch-writes every media entity (one index flush). */
export async function fetchAnilistHomeFeed(
  variables: Record<string, unknown>,
): Promise<AnilistHomeFeedRaw> {
  const res = await anilistGraphql<{
    data: Record<keyof AnilistHomeFeedRaw, { media: AnilistMediaLike[] }>;
  }>(HOME_FEED_QUERY, variables, ANILIST_FEED_NS);
  const payload: AnilistHomeFeedRaw = {
    trending: res.data.trending.media,
    season: res.data.season.media,
    nextSeason: res.data.nextSeason.media,
    popular: res.data.popular.media,
    top: res.data.top.media,
  };
  const items: { malId: number; media: any }[] = [];
  for (const list of Object.values(payload)) {
    if (!Array.isArray(list)) continue;
    for (const m of list) {
      const malId = m?.idMal ?? m?.id;
      if (malId != null && typeof m === "object")
        items.push({ malId, media: m });
    }
  }
  await setAnimeMediaMany(items).catch(() => {});
  return payload;
}

export function mapAnilistHomeFeed(raw: AnilistHomeFeedRaw): HomeFeed {
  return {
    trending: mapList(raw.trending),
    season: mapList(raw.season),
    nextSeason: mapList(raw.nextSeason),
    popular: mapList(raw.popular),
    top: mapList(raw.top),
  };
}

// ---------------------------------------------------------------------------------------------
// Recommendations for Home ("because you watched")
// ---------------------------------------------------------------------------------------------

const DISCOVERY_QUERY = `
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

export const ANILIST_DISCOVERY_NS = "ANILIST_DISCOVERY_RECS";

/** Stored payload of ANILIST_DISCOVERY_RECS: raw recommended media. */
export async function fetchAnilistDiscoveryRecs(
  malId: number,
): Promise<AnilistMediaLike[]> {
  const res = await anilistGraphql<{
    data?: {
      Page?: {
        media?: {
          recommendations?: {
            nodes?: { mediaRecommendation?: AnilistMediaLike | null }[];
          };
        }[];
      };
    };
  }>(DISCOVERY_QUERY, { malId }, ANILIST_DISCOVERY_NS);
  const nodes = res?.data?.Page?.media?.[0]?.recommendations?.nodes ?? [];
  return nodes
    .map((n) => n?.mediaRecommendation)
    .filter((m): m is AnilistMediaLike => !!m?.idMal);
}

export const mapAnilistList = mapList;

// ---------------------------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------------------------

const SEARCH_QUERY = `
  query (
    $search: String, $perPage: Int, $sort: [MediaSort],
    $seasonYear: Int, $season: MediaSeason, $format: MediaFormat,
    $status: MediaStatus, $genre: String
  ) {
    Page(page: 1, perPage: $perPage) {
      media(
        search: $search, type: ANIME, sort: $sort, isAdult: false,
        seasonYear: $seasonYear, season: $season, format: $format,
        status: $status, genre: $genre
      ) {
        id
        idMal
        title { english romaji native }
        synonyms
        coverImage { large }
        description(asHtml: false)
        averageScore
        episodes
        popularity
        format
        seasonYear
        startDate { year }
      }
    }
  }
`;

export const ANILIST_SEARCH_NS = "ANILIST_SEARCH";

/** AniList search (memory-cached ~1 h per normalized query + filters). */
export async function searchAnilist(
  query: string,
  filters: SearchFilters,
): Promise<MediaSummary[]> {
  return (
    (await cachedQuery<MediaSummary[]>(
      ANILIST_SEARCH_NS,
      normalizeSearchKey(query, filters),
      async () => {
        const data = await anilistGraphql<{
          data?: { Page?: { media?: AnilistMediaLike[] } };
        }>(
          SEARCH_QUERY,
          buildSearchVariables(query, filters),
          ANILIST_SEARCH_NS,
        );
        return mapList(data?.data?.Page?.media);
      },
    )) ?? []
  );
}

const TRENDING_QUERY = `
  query {
    Page(page: 1, perPage: 12) {
      media(sort: TRENDING_DESC, type: ANIME, isAdult: false) {
        id
        idMal
        title { english romaji }
        coverImage { large }
      }
    }
  }
`;

export const ANILIST_TRENDING_NS = "ANILIST_TRENDING_SUGGEST";
/** v2: stores raw AniList media (v1 stored a screen-specific shape). */
export const TRENDING_KEY = "trending:v2";

export async function fetchAnilistTrending(): Promise<AnilistMediaLike[]> {
  const data = await anilistGraphql<{
    data?: { Page?: { media?: AnilistMediaLike[] } };
  }>(TRENDING_QUERY, undefined, ANILIST_TRENDING_NS);
  return (data?.data?.Page?.media ?? []).filter((m) => m.idMal != null);
}

// ---------------------------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------------------------

export interface AnilistDetailsResult {
  details: MediaDetails;
  /** The full AniList record, for child components not yet on the neutral model. */
  legacy: Record<string, unknown>;
}

function toResult(media: unknown): AnilistDetailsResult | null {
  const details = fromAnilistDetails(media as AnilistMediaLike);
  return details ? { details, legacy: media as Record<string, unknown> } : null;
}

/** Cached-first AniList details (see entities/animeDetails.ts); onPartial gets a Home/Discover record. */
export async function loadAnilistDetails(
  malId: number,
  opts: { onPartial?: (r: AnilistDetailsResult) => void } = {},
): Promise<AnilistDetailsResult | null> {
  const media = await loadAnimeDetails(malId, {
    onPartial: opts.onPartial
      ? (partial) => {
          const r = toResult(partial);
          if (r) opts.onPartial?.(r);
        }
      : undefined,
  });
  return toResult(media);
}

/** Cached AniList details only (no request). */
export async function readCachedAnilistDetails(
  malId: number,
): Promise<AnilistDetailsResult | null> {
  const media = await getAnimeMedia(malId);
  return media && (media as { idMal?: number }).idMal === malId
    ? toResult(media)
    : null;
}
