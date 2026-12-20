/**
 * Kitsu adapter: second fallback (after Jikan) for details and search when AniList is down.
 * Kitsu ids are mapped to MAL ids through Kitsu's own mapping records (myanimelist/anime).
 */

import { fetchWithSourceHealth } from "@/cache/fetchWithSourceHealth";
import type { MediaDate, MediaDetails, MediaSummary } from "./types";

const KITSU_BASE = "https://kitsu.io/api/edge";
const NS = "METADATA_FALLBACK";

export interface KitsuAnimeResource {
  id?: string;
  type?: string;
  attributes?: {
    canonicalTitle?: string | null;
    titles?: {
      en?: string | null;
      en_jp?: string | null;
      ja_jp?: string | null;
    } | null;
    abbreviatedTitles?: (string | null)[] | null;
    synopsis?: string | null;
    posterImage?: { large?: string | null; original?: string | null } | null;
    coverImage?: { large?: string | null; original?: string | null } | null;
    averageRating?: string | null;
    userCount?: number | null;
    episodeCount?: number | null;
    subtype?: string | null;
    status?: string | null;
    startDate?: string | null;
    endDate?: string | null;
  };
  relationships?: {
    mappings?: { data?: { id?: string; type?: string }[] | null } | null;
  };
}

interface KitsuMapping {
  id?: string;
  type?: string;
  attributes?: { externalSite?: string; externalId?: string };
}

const FORMAT: Record<string, string> = {
  TV: "TV",
  movie: "MOVIE",
  OVA: "OVA",
  ONA: "ONA",
  special: "SPECIAL",
  music: "MUSIC",
};
const STATUS: Record<string, string> = {
  finished: "FINISHED",
  current: "RELEASING",
  upcoming: "NOT_YET_RELEASED",
  unreleased: "NOT_YET_RELEASED",
  tba: "NOT_YET_RELEASED",
};

function parseDate(s: string | null | undefined): MediaDate | null {
  const m = s ? /^(\d{4})-(\d{2})-(\d{2})/.exec(s) : null;
  return m
    ? { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) }
    : null;
}

export function fromKitsuAnime(
  a: KitsuAnimeResource | null | undefined,
  malId: number,
): MediaSummary | null {
  const at = a?.attributes;
  if (!at || !malId) return null;
  const rating = at.averageRating != null ? Number(at.averageRating) : NaN;
  return {
    malId,
    anilistId: null,
    title: {
      english: at.titles?.en ?? null,
      romaji: at.titles?.en_jp ?? at.canonicalTitle ?? null,
      native: at.titles?.ja_jp ?? null,
    },
    synonyms: (at.abbreviatedTitles ?? []).filter((s): s is string => !!s),
    coverImage: at.posterImage?.large ?? at.posterImage?.original ?? null,
    bannerImage: at.coverImage?.large ?? at.coverImage?.original ?? null,
    description: at.synopsis ?? null,
    // Kitsu averageRating is already 0-100 (string).
    score: Number.isFinite(rating) ? Math.round(rating) : null,
    popularity: at.userCount ?? null,
    episodes: at.episodeCount ?? null,
    format: at.subtype
      ? (FORMAT[at.subtype] ?? at.subtype.toUpperCase())
      : null,
    status: at.status ? (STATUS[at.status] ?? null) : null,
    seasonYear: parseDate(at.startDate)?.year ?? null,
    genres: [],
    nextAiring: null,
    provider: "kitsu",
  };
}

export function fromKitsuDetails(
  a: KitsuAnimeResource | null | undefined,
  malId: number,
): MediaDetails | null {
  const base = fromKitsuAnime(a, malId);
  if (!base) return null;
  return {
    ...base,
    startDate: parseDate(a?.attributes?.startDate),
    endDate: parseDate(a?.attributes?.endDate),
    partial: true,
    reviewCount: null,
    recommendationCount: null,
  };
}

export async function kitsuAnimeDetails(
  malId: number,
): Promise<MediaDetails | null> {
  const url =
    `${KITSU_BASE}/mappings?filter[externalSite]=myanimelist/anime` +
    `&filter[externalId]=${encodeURIComponent(String(malId))}&include=item&page[limit]=1`;
  const res = await fetchWithSourceHealth<{ included?: KitsuAnimeResource[] }>(
    url,
    {
      source: "kitsu",
      namespace: NS,
    },
  );
  const anime = (res.data?.included ?? []).find((x) => x?.type === "anime");
  return fromKitsuDetails(anime, malId);
}

/** Map search hits to MAL ids via the included mapping records; hits without one are dropped. */
export function mapKitsuSearch(body: {
  data?: KitsuAnimeResource[];
  included?: KitsuMapping[];
}): MediaSummary[] {
  const malByMappingId = new Map<string, number>();
  for (const inc of body.included ?? []) {
    if (
      inc?.type !== "mappings" ||
      inc.attributes?.externalSite !== "myanimelist/anime"
    )
      continue;
    const n = Number(inc.attributes.externalId);
    if (inc.id && Number.isInteger(n) && n > 0) malByMappingId.set(inc.id, n);
  }
  const out: MediaSummary[] = [];
  for (const a of body.data ?? []) {
    const ids = a.relationships?.mappings?.data ?? [];
    const malId = ids
      .map((r) => (r.id ? malByMappingId.get(r.id) : undefined))
      .find((n) => n != null);
    const m = malId ? fromKitsuAnime(a, malId) : null;
    if (m) out.push(m);
  }
  return out;
}

export async function kitsuSearch(query: string): Promise<MediaSummary[]> {
  const q = query.trim();
  if (!q) return [];
  const url = `${KITSU_BASE}/anime?filter[text]=${encodeURIComponent(q)}&include=mappings&page[limit]=20`;
  const res = await fetchWithSourceHealth<{
    data?: KitsuAnimeResource[];
    included?: KitsuMapping[];
  }>(url, {
    source: "kitsu",
    namespace: NS,
  });
  return mapKitsuSearch(res.data ?? {});
}
