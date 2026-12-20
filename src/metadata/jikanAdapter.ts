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
  season?: string | null;
  genres?: { name?: string | null }[] | null;
  themes?: { name?: string | null }[] | null;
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

const SEASONS = ["WINTER", "SPRING", "SUMMER", "FALL"] as const;
/** First month of each season (the app's convention: WINTER = Jan-Mar, see getSeasonsDynamic). */
const SEASON_START_MONTH: Record<string, number> = {
  WINTER: 1,
  SPRING: 4,
  SUMMER: 7,
  FALL: 10,
};

/** MAL renamed some genres; MAL "themes" that AniList lists as genres count as genres. */
const GENRE_RENAME: Record<string, string> = { Suspense: "Thriller" };
const THEMES_AS_GENRES = new Set([
  "Mecha",
  "Music",
  "Psychological",
  "Mahou Shoujo",
]);

/**
 * AniList genre name -> Jikan (MAL) genre id for `/anime?genres=`. MAL files Mecha, Music,
 * Psychological and Mahou Shoujo as themes; the genres parameter accepts their ids too.
 */
export const JIKAN_GENRE_IDS: Record<string, number> = {
  Action: 1,
  Adventure: 2,
  Comedy: 4,
  Drama: 8,
  Ecchi: 9,
  Fantasy: 10,
  Horror: 14,
  "Mahou Shoujo": 66,
  Mecha: 18,
  Music: 19,
  Mystery: 7,
  Psychological: 40,
  Romance: 22,
  "Sci-Fi": 24,
  "Slice of Life": 36,
  Sports: 30,
  Supernatural: 37,
  Thriller: 41,
};

function seasonOf(a: JikanAnime): string | null {
  const named = a.season?.toUpperCase();
  if (named && (SEASONS as readonly string[]).includes(named)) return named;
  const month = a.aired?.prop?.from?.month;
  return month != null && month >= 1 && month <= 12
    ? SEASONS[Math.floor((month - 1) / 3)]
    : null;
}

function genresOf(a: JikanAnime): string[] {
  const out: string[] = [];
  for (const g of a.genres ?? []) {
    const name = g?.name ? (GENRE_RENAME[g.name] ?? g.name) : null;
    if (name && !out.includes(name)) out.push(name);
  }
  for (const t of a.themes ?? []) {
    if (t?.name && THEMES_AS_GENRES.has(t.name) && !out.includes(t.name))
      out.push(t.name);
  }
  return out;
}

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
    season: seasonOf(a),
    genres: genresOf(a),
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
/** TV_SHORT has no MAL type: searched as TV and not narrowed further. */
const SEARCH_TYPE: Record<string, string> = {
  TV: "tv",
  TV_SHORT: "tv",
  MOVIE: "movie",
  OVA: "ova",
  ONA: "ona",
  SPECIAL: "special",
  MUSIC: "music",
};

export interface JikanSearchPlan {
  /** Request paths; several (one per season) are merged in order, deduplicated by MAL id. */
  paths: string[];
  /** Filters Jikan can't express: applied to the normalized results (see matchesFilters). */
  clientFilters: SearchFilters;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * How a search maps onto Jikan.
 * - Browsing (no query) by year: the season lists /seasons/{year}/{season} (all four seasons for
 *   a year alone, merged by popularity), with type as `filter`; genre / status are checked on
 *   the results. /anime ordered by popularity would mostly return shows from later years.
 * - Otherwise /anime with type / status / genres params and a start_date lower bound (Jikan's
 *   end_date bounds the *end* of airing, which would drop shows still airing, so the upper bound
 *   and the season are checked on the results instead).
 */
export function planJikanSearch(
  query: string,
  filters: SearchFilters,
): JikanSearchPlan {
  const q = query.trim();
  const season = filters.season ? filters.season.toUpperCase() : null;
  const knownSeason = season && SEASON_START_MONTH[season] ? season : null;
  const year = filters.year || null;
  const type = filters.format ? SEARCH_TYPE[filters.format] : undefined;
  const clientFilters: SearchFilters = {};
  const unexpressedFormat = filters.format && !type;

  if (!q && year && (knownSeason || !season)) {
    const p = new URLSearchParams({ sfw: "true", limit: "25" });
    if (type) p.set("filter", type);
    if (unexpressedFormat) clientFilters.format = filters.format;
    if (filters.genre) clientFilters.genre = filters.genre;
    if (filters.status) clientFilters.status = filters.status;
    const seasons = knownSeason ? [knownSeason] : [...SEASONS];
    return {
      paths: seasons.map(
        (s) => `/seasons/${year}/${s.toLowerCase()}?${p.toString()}`,
      ),
      clientFilters,
    };
  }

  const p = new URLSearchParams({ sfw: "true", limit: "25" });
  if (q) p.set("q", q);
  else {
    p.set("order_by", "members");
    p.set("sort", "desc");
  }
  if (type) p.set("type", type);
  if (unexpressedFormat) clientFilters.format = filters.format;
  if (filters.status) {
    if (SEARCH_STATUS[filters.status])
      p.set("status", SEARCH_STATUS[filters.status]);
    else clientFilters.status = filters.status;
  }
  if (filters.genre) {
    const id = JIKAN_GENRE_IDS[filters.genre];
    if (id) p.set("genres", String(id));
    else clientFilters.genre = filters.genre;
  }
  if (year) {
    const month = knownSeason ? SEASON_START_MONTH[knownSeason] : 1;
    p.set("start_date", `${year}-${pad(month)}-01`);
    clientFilters.year = year;
  }
  if (season) clientFilters.season = season;
  return { paths: [`/anime?${p.toString()}`], clientFilters };
}

/** First Jikan search URL path (see planJikanSearch). */
export function jikanSearchPath(query: string, filters: SearchFilters): string {
  return planJikanSearch(query, filters).paths[0];
}

/** Does a normalized record satisfy the given filters? Unknown values never match. */
export function matchesFilters(m: MediaSummary, f: SearchFilters): boolean {
  if (f.year && m.seasonYear !== f.year) return false;
  if (f.season && m.season !== f.season.toUpperCase()) return false;
  if (f.format && m.format !== f.format) return false;
  if (f.status && m.status !== f.status) return false;
  if (f.genre && !m.genres.includes(f.genre)) return false;
  return true;
}

export async function jikanSearch(
  query: string,
  filters: SearchFilters,
): Promise<MediaSummary[]> {
  const { paths, clientFilters } = planJikanSearch(query, filters);
  const settled = await Promise.allSettled(
    paths.map((path) => getJson<{ data?: JikanAnime[] }>(path)),
  );
  if (settled.every((r) => r.status === "rejected"))
    throw (settled[0] as PromiseRejectedResult).reason;
  const seen = new Set<number>();
  const out: MediaSummary[] = [];
  for (const r of settled) {
    if (r.status !== "fulfilled") continue;
    for (const m of mapList(r.value?.data)) {
      if (seen.has(m.malId) || !matchesFilters(m, clientFilters)) continue;
      seen.add(m.malId);
      out.push(m);
    }
  }
  // Several season lists: most popular first, like a single search.
  if (paths.length > 1)
    out.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
  return out;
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
