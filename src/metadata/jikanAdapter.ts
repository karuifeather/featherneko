/**
 * Jikan (MyAnimeList) adapter: fallback metadata when AniList is unavailable. Jikan is keyed by
 * MAL id natively, so its records drop straight into the app's MAL-id keyed model.
 * All requests go through the shared runner (source 'jikan': 3/s, 60/min, circuit breaker).
 */

import { fetchWithSourceHealth } from "@/cache/fetchWithSourceHealth";
import type {
  HomeFeed,
  MediaDate,
  MediaDetails,
  MediaSummary,
  SearchFilters,
} from "./types";

export const JIKAN_BASE = "https://api.jikan.moe/v4";

export interface JikanAnime {
  mal_id?: number;
  title?: string | null;
  title_english?: string | null;
  title_japanese?: string | null;
  title_synonyms?: string[] | null;
  images?: {
    jpg?: { large_image_url?: string | null; image_url?: string | null } | null;
  } | null;
  synopsis?: string | null;
  score?: number | null;
  members?: number | null;
  episodes?: number | null;
  type?: string | null;
  status?: string | null;
  year?: number | null;
  genres?: { name?: string | null }[] | null;
  aired?: {
    prop?: {
      from?: {
        day?: number | null;
        month?: number | null;
        year?: number | null;
      } | null;
      to?: {
        day?: number | null;
        month?: number | null;
        year?: number | null;
      } | null;
    } | null;
  } | null;
}

const FORMAT: Record<string, string> = {
  tv: "TV",
  movie: "MOVIE",
  ova: "OVA",
  ona: "ONA",
  special: "SPECIAL",
  "tv special": "SPECIAL",
  music: "MUSIC",
};

const STATUS: Record<string, string> = {
  "finished airing": "FINISHED",
  "currently airing": "RELEASING",
  "not yet aired": "NOT_YET_RELEASED",
};

const toDate = (
  d:
    | { day?: number | null; month?: number | null; year?: number | null }
    | null
    | undefined,
): MediaDate | null =>
  d && (d.year != null || d.month != null || d.day != null)
    ? { year: d.year ?? null, month: d.month ?? null, day: d.day ?? null }
    : null;

export function fromJikanAnime(
  a: JikanAnime | null | undefined,
): MediaSummary | null {
  if (!a?.mal_id) return null;
  return {
    malId: a.mal_id,
    anilistId: null,
    // MAL's main title is the romanized one.
    title: {
      english: a.title_english ?? null,
      romaji: a.title ?? null,
      native: a.title_japanese ?? null,
    },
    synonyms: (a.title_synonyms ?? []).filter(Boolean),
    coverImage:
      a.images?.jpg?.large_image_url ?? a.images?.jpg?.image_url ?? null,
    bannerImage: null,
    description: a.synopsis ?? null,
    // MAL scores are 0-10; the model is 0-100.
    score: a.score != null ? Math.round(a.score * 10) : null,
    popularity: a.members ?? null,
    episodes: a.episodes ?? null,
    format: a.type
      ? (FORMAT[a.type.toLowerCase()] ?? a.type.toUpperCase())
      : null,
    status: a.status ? (STATUS[a.status.toLowerCase()] ?? null) : null,
    seasonYear: a.year ?? a.aired?.prop?.from?.year ?? null,
    genres: (a.genres ?? [])
      .map((g) => g?.name)
      .filter((g): g is string => !!g),
    nextAiring: null,
    provider: "jikan",
  };
}

export function fromJikanDetails(
  a: JikanAnime | null | undefined,
): MediaDetails | null {
  const base = fromJikanAnime(a);
  if (!base || !a) return null;
  return {
    ...base,
    startDate: toDate(a.aired?.prop?.from),
    endDate: toDate(a.aired?.prop?.to),
    partial: true,
    reviewCount: null,
    recommendationCount: null,
  };
}

const mapList = (list: JikanAnime[] | undefined): MediaSummary[] =>
  (list ?? []).map(fromJikanAnime).filter((m): m is MediaSummary => m != null);

const NS = "METADATA_FALLBACK";

async function getJson<T>(path: string): Promise<T> {
  const res = await fetchWithSourceHealth<T>(`${JIKAN_BASE}${path}`, {
    source: "jikan",
    namespace: NS,
  });
  return res.data;
}

export async function jikanAnimeDetails(
  malId: number,
): Promise<MediaDetails | null> {
  const body = await getJson<{ data?: JikanAnime }>(`/anime/${malId}`);
  return fromJikanDetails(body?.data);
}

const SEARCH_STATUS: Record<string, string> = {
  RELEASING: "airing",
  FINISHED: "complete",
  NOT_YET_RELEASED: "upcoming",
};
const SEARCH_TYPE: Record<string, string> = {
  TV: "tv",
  MOVIE: "movie",
  OVA: "ova",
  ONA: "ona",
  SPECIAL: "special",
};

/** Jikan search URL path. Season / genre filters have no direct Jikan equivalent and are dropped. */
export function jikanSearchPath(query: string, filters: SearchFilters): string {
  const p = new URLSearchParams({ sfw: "true", limit: "25" });
  const q = query.trim();
  if (q) p.set("q", q);
  else {
    p.set("order_by", "members");
    p.set("sort", "desc");
  }
  if (filters.format && SEARCH_TYPE[filters.format])
    p.set("type", SEARCH_TYPE[filters.format]);
  if (filters.status && SEARCH_STATUS[filters.status])
    p.set("status", SEARCH_STATUS[filters.status]);
  if (filters.year) {
    p.set("start_date", `${filters.year}-01-01`);
    p.set("end_date", `${filters.year}-12-31`);
  }
  return `/anime?${p.toString()}`;
}

export async function jikanSearch(
  query: string,
  filters: SearchFilters,
): Promise<MediaSummary[]> {
  const body = await getJson<{ data?: JikanAnime[] }>(
    jikanSearchPath(query, filters),
  );
  return mapList(body?.data);
}

/** A reduced Home feed from MAL lists (AniList's trending has no MAL equivalent: top airing). */
export async function jikanHomeFeed(): Promise<HomeFeed> {
  const paths = {
    trending: "/top/anime?filter=airing&limit=12&sfw=true",
    season: "/seasons/now?limit=12&sfw=true",
    nextSeason: "/seasons/upcoming?limit=12&sfw=true",
    popular: "/top/anime?filter=bypopularity&limit=12&sfw=true",
    top: "/top/anime?limit=10&sfw=true",
  } as const;
  const keys = Object.keys(paths) as (keyof typeof paths)[];
  const settled = await Promise.allSettled(
    keys.map((k) => getJson<{ data?: JikanAnime[] }>(paths[k])),
  );
  if (settled.every((s) => s.status === "rejected"))
    throw (settled[0] as PromiseRejectedResult).reason;
  const out = {} as HomeFeed;
  keys.forEach((k, i) => {
    const s = settled[i];
    out[k] = s.status === "fulfilled" ? mapList(s.value?.data) : [];
  });
  return out;
}
