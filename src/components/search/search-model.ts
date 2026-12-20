import type { MediaSummary } from '@/metadata';
import { plainText } from '@/utils/animeUi';
import { titleFields } from '@/utils/displayTitle';

/** Row model for a search hit. */
export interface SearchResultItem {
  mal_id: number;
  title: string;
  titleEnglish?: string;
  titleRomaji?: string;
  /** All title variants (english, romaji, native, synonyms) for ranking. */
  titles?: string[];
  synopsis?: string;
  score?: number | null;
  episodes?: number | null;
  popularity?: number | null;
  year?: number | null;
  format?: string | null;
  image: string;
}

export interface TrendingItem {
  mal_id: number;
  title: string;
  titleEnglish?: string;
  titleRomaji?: string;
  image: string;
}

/** Typo recovery: `applied` = results shown are for `title`, else a tappable hint. */
export type SearchSuggestion = { title: string; applied: boolean };

export type SortOption = 'relevance' | 'score' | 'title' | 'popularity';
export const SORT_OPTIONS: SortOption[] = ['relevance', 'score', 'title', 'popularity'];

export const SEASONS = ['WINTER', 'SPRING', 'SUMMER', 'FALL'];
export const FORMATS = ['TV', 'MOVIE', 'OVA', 'ONA', 'SPECIAL'];
export const STATUSES: { key: string; label: string }[] = [
  { key: 'RELEASING', label: 'Airing' },
  { key: 'FINISHED', label: 'Finished' },
  { key: 'NOT_YET_RELEASED', label: 'Upcoming' },
];

/** "WINTER" -> "Winter". */
export const cap = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

/** Provider-neutral search hit -> this screen's row model. */
export function toSearchResultItem(m: MediaSummary): SearchResultItem {
  return {
    mal_id: m.malId,
    ...titleFields(m.title, 'Untitled'),
    titles: [m.title.english, m.title.romaji, m.title.native, ...m.synonyms].filter((t): t is string => !!t),
    synopsis: m.description ? plainText(m.description) : undefined,
    score: m.score != null ? Number((m.score / 10).toFixed(1)) : null, // 10-point; render with toFixed(1)
    episodes: m.episodes,
    popularity: m.popularity,
    year: m.seasonYear,
    format: m.format,
    image: m.coverImage ?? '',
  };
}
