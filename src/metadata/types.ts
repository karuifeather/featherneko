/**
 * Provider-neutral metadata model used by screens (Home, Search, Details).
 *
 * Screens ask the metadata repository (src/metadata) for these records and never see a provider
 * schema (AniList GraphQL, Jikan, Kitsu JSON:API). Each provider has an adapter that maps its
 * payload into this model, so falling back to (or swapping in) another provider never requires a
 * screen change.
 *
 * Keyed by MAL id like the rest of the app. Scores are 0-100 (AniList scale) everywhere.
 */

export type MetadataProviderId = "anilist" | "jikan" | "kitsu";

export interface MediaTitle {
  english: string | null;
  romaji: string | null;
  native: string | null;
}

export interface MediaDate {
  year: number | null;
  month: number | null;
  day: number | null;
}

export interface MediaSummary {
  malId: number;
  /** AniList id when known (direct streaming providers resolve by it); null from fallbacks. */
  anilistId: number | null;
  title: MediaTitle;
  synonyms: string[];
  coverImage: string | null;
  bannerImage: string | null;
  /** May contain light HTML (AniList); render through the existing plain-text helpers. */
  description: string | null;
  /** 0-100. */
  score: number | null;
  popularity: number | null;
  episodes: number | null;
  /** AniList vocabulary: TV, TV_SHORT, MOVIE, OVA, ONA, SPECIAL, MUSIC. */
  format: string | null;
  /** AniList vocabulary: FINISHED, RELEASING, NOT_YET_RELEASED, CANCELLED, HIATUS. */
  status: string | null;
  seasonYear: number | null;
  /** AniList vocabulary: WINTER, SPRING, SUMMER, FALL. Optional: not every adapter knows it. */
  season?: string | null;
  genres: string[];
  nextAiring: { episode: number; airingAt: number } | null;
  /** Which provider produced the record. */
  provider: MetadataProviderId;
}

export interface MediaDetails extends MediaSummary {
  startDate: MediaDate | null;
  endDate: MediaDate | null;
  /**
   * True when the record is a degraded fallback (not the full AniList record): the screen keeps
   * showing it and retries the primary provider quietly.
   */
  partial: boolean;
  /** Review / recommendation totals (drive the tab strip); null = unknown / not offered. */
  reviewCount: number | null;
  recommendationCount: number | null;
}

export interface HomeFeed {
  trending: MediaSummary[];
  season: MediaSummary[];
  nextSeason: MediaSummary[];
  popular: MediaSummary[];
  top: MediaSummary[];
}

export interface SearchFilters {
  year?: number | null;
  season?: string | null;
  format?: string | null;
  status?: string | null;
  genre?: string | null;
}

/** A repository answer plus where it came from (screens may label degraded data). */
export interface MetadataResult<T> {
  data: T;
  provider: MetadataProviderId;
}
