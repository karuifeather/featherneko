/** Shared types for the Discover feed. Pure (no React Native imports) so logic is unit-testable. */

export const MATURE_GENRE = 'Ecchi';

export interface DiscoverTag {
  name: string;
  rank: number;
}

/** Normalized, cache-friendly card payload (spoiler tags already removed). */
export interface DiscoverCard {
  malId: number;
  anilistId: number;
  title: string;
  /** Both languages (absent on cards cached before the title setting); see getDisplayTitle(). */
  titleEnglish?: string;
  titleRomaji?: string;
  cover: string;
  coverColor: string | null;
  banner: string | null;
  genres: string[];
  tags: DiscoverTag[];
  score: number | null; // AniList averageScore 0-100
  popularity: number;
  format: string | null;
  status: string | null;
  episodes: number | null;
  year: number | null;
  description: string;
  /** MAL ids of PREQUEL anime relations (empty when this is a first entry). */
  prequelMalIds: number[];
}

export type CandidateSource = 'rec' | 'taste' | 'explore';
export type ExploreFlavor = 'gem' | 'wild' | 'trending';

export interface Candidate {
  card: DiscoverCard;
  source: CandidateSource;
  /** Highest-rated seed that recommended this card (rec source). */
  seedMalId?: number;
  seedTitle?: string;
  seedTitleEnglish?: string;
  seedTitleRomaji?: string;
  /** Sum of AniList recommendation ratings across seeds. */
  recRating?: number;
  /** How many distinct seeds recommended this card. */
  seedCount?: number;
  /** Genre the taste pool was filtered on (taste source). */
  poolGenre?: string;
  flavor?: ExploreFlavor;
}

export interface Reason {
  kind: 'seed' | 'genre' | 'gem' | 'different' | 'trending';
  label: string;
  /** For 'seed' reasons: label = `${seedPrefix}${seed title}`; the title is re-resolved at render. */
  seedPrefix?: string;
  seed?: { title?: string; titleEnglish?: string; titleRomaji?: string };
}

/** Sparse weight vector. Keys are `g:<Genre>` or `t:<Tag>`. */
export type Vec = Record<string, number>;

export type FeedMode = 'foryou' | 'surprise';

export type ActionKind = 'like' | 'watchlist' | 'watched' | 'nope' | 'open' | 'dwell' | 'skip' | 'loved';
