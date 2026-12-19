/** Pure types for the vault. Keyed by AniList id (vault titles often have no MAL id). */

export interface VaultTag {
  name: string;
  rank: number;
}

export interface VaultCard {
  /** Primary key everywhere in the vault. */
  anilistId: number;
  /** MAL id when AniList knows one; may be null. Never use as a key. */
  malId: number | null;
  title: string;
  cover: string;
  coverColor: string | null;
  banner: string | null;
  genres: string[];
  tags: VaultTag[];
  score: number | null;
  popularity: number;
  format: string | null;
  status: string | null;
  episodes: number | null;
  year: number | null;
  description: string;
}

export type VaultSort = 'SCORE_DESC' | 'POPULARITY_DESC' | 'TRENDING_DESC' | 'START_DATE_DESC';

export interface VaultPoolSpec {
  page: number;
  perPage?: number;
  sort: VaultSort;
  search?: string;
  genreIn?: string[];
  genreNotIn?: string[];
  tagIn?: string[];
  minScore?: number;
  /** Phase 2 additions (optional, all additive). */
  year?: number;
  status?: VaultStatus;
  statusNot?: VaultStatus;
  /** Exclude these AniList ids. */
  idNotIn?: number[];
}

export type VaultStatus = 'FINISHED' | 'RELEASING' | 'NOT_YET_RELEASED' | 'CANCELLED' | 'HIATUS';

/** Full details payload for the vault details screen. */
export interface VaultDetail {
  card: VaultCard;
  /** Next episode number that has not aired yet (null when unknown / finished). */
  nextEpisode: number | null;
  nextAiringAt: number | null;
  startYear: number | null;
  studios: string[];
  recommendations: VaultCard[];
}
