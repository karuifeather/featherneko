/** Search/browse filter model for the vault. Pure: maps UI filters to a VaultPoolSpec. */
import type { VaultPoolSpec, VaultSort } from '../types';

export interface VaultFilters {
  query: string;
  genres: string[];
  tags: string[];
  year: number | null;
  sort: VaultSort;
}

export const DEFAULT_FILTERS: VaultFilters = {
  query: '',
  genres: [],
  tags: [],
  year: null,
  sort: 'POPULARITY_DESC',
};

export function countActiveFilters(f: VaultFilters): number {
  return f.genres.length + f.tags.length + (f.year != null ? 1 : 0) + (f.sort !== DEFAULT_FILTERS.sort ? 1 : 0);
}

/** True when nothing is set: the search screen shows recent searches instead of results. */
export function isEmptySearch(f: VaultFilters): boolean {
  return f.query.trim() === '' && countActiveFilters(f) === 0;
}

export function toggleIn(list: readonly string[], v: string): string[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

export function filtersToSpec(f: VaultFilters, page: number, perPage = 24): VaultPoolSpec {
  const q = f.query.trim();
  return {
    page,
    perPage,
    // A text search ranks by relevance server-side; keep the chosen sort only when browsing.
    sort: f.sort,
    ...(q ? { search: q } : {}),
    ...(f.genres.length ? { genreIn: f.genres } : {}),
    ...(f.tags.length ? { tagIn: f.tags } : {}),
    ...(f.year != null ? { year: f.year } : {}),
  };
}

/** Stable cache key for a spec (sorted keys, no undefined). */
export function specKey(spec: VaultPoolSpec): string {
  const entries = Object.entries(spec)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return JSON.stringify(entries);
}
