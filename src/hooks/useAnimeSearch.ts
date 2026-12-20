import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { searchAnime } from '@/metadata';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';
import { countActiveFilters, type SearchFilters } from '@/utils/animeUi';
import { rankSearchResults, shouldAttemptTypoRecovery } from '@/utils/searchRanking';
import { suggestTitle } from '@/utils/searchSuggest';
import {
  toSearchResultItem,
  type SearchResultItem,
  type SearchSuggestion,
  type SortOption,
} from '@/components/search/search-model';

const SEARCH_DEBOUNCE_MS = 350;

/**
 * Search tab state: debounced query -> `keyword`, filters, sort, and the fetch with typo
 * recovery. Stale responses (the user kept typing) are dropped via a request id.
 *
 * @param localTitles Titles for the offline "Did you mean" fallback (read through a ref so
 *   they never trigger a refetch).
 */
export function useAnimeSearch(localTitles: string[]) {
  const dt = useDisplayTitle();
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [suggestion, setSuggestion] = useState<SearchSuggestion | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [keyword, setKeyword] = useState('');
  const [filters, setFilters] = useState<SearchFilters>({});
  const [sortBy, setSortBy] = useState<SortOption>('relevance');
  const requestIdRef = useRef(0);

  const activeFilterCount = countActiveFilters(filters);
  const hasQuery = keyword.length > 0 || activeFilterCount > 0;

  // Search-as-you-type: debounce typing into `keyword`.
  useEffect(() => {
    const t = setTimeout(() => setKeyword(searchQuery.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const localTitlesRef = useRef<string[]>([]);
  localTitlesRef.current = localTitles;

  const fetchSearchResults = useCallback(async () => {
    if (!hasQuery) {
      requestIdRef.current++;
      setSearchResults([]);
      setSuggestion(null);
      setLoading(false);
      setError(null);
      return;
    }
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      // Repository: AniList (memory memo ~1 h per normalized query + filters), Jikan / Kitsu
      // when AniList is unavailable.
      const runSearch = async (q: string) => (await searchAnime(q, filters)).data.map(toSearchResultItem);

      let results = rankSearchResults(await runSearch(keyword), keyword);
      let nextSuggestion: SearchSuggestion | null = null;

      // Typo recovery (bounded: 1 Kitsu fuzzy lookup + 1 AniList re-query). Failures here
      // never surface as an error; the plain results / empty state stay.
      if (keyword && shouldAttemptTypoRecovery(keyword, results.length)) {
        try {
          const title = await suggestTitle(keyword, localTitlesRef.current);
          if (reqId !== requestIdRef.current) return;
          if (title) {
            if (results.length === 0) {
              const corrected = rankSearchResults(await runSearch(title), title);
              if (corrected.length > 0) {
                results = corrected;
                nextSuggestion = { title, applied: true };
              }
            } else {
              nextSuggestion = { title, applied: false };
            }
          }
        } catch (err) {
          if (__DEV__) console.warn('Search typo recovery failed:', err);
        }
      }

      // Outdated response (user kept typing): ignore.
      if (reqId !== requestIdRef.current) return;
      setSearchResults(results);
      setSuggestion(nextSuggestion);
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      if (__DEV__) console.warn('Error fetching search results:', err);
      setError('Failed to load results. Check your connection.');
      setSearchResults([]);
      setSuggestion(null);
    } finally {
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [keyword, filters, hasQuery]);

  useEffect(() => {
    fetchSearchResults();
  }, [fetchSearchResults]);

  const sortedResults = useMemo(() => {
    if (sortBy === 'relevance' || searchResults.length === 0) return searchResults;
    const copy = [...searchResults];
    if (sortBy === 'score') copy.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    else if (sortBy === 'title') copy.sort((a, b) => dt(a).localeCompare(dt(b)));
    else if (sortBy === 'popularity') copy.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
    return copy;
  }, [searchResults, sortBy, dt]);

  /** Toggle a filter value; picking the active value clears it. */
  const toggleFilter = <K extends keyof SearchFilters>(k: K, v: SearchFilters[K]) =>
    setFilters((f) => ({ ...f, [k]: f[k] === v ? null : v }));

  return {
    searchQuery,
    setSearchQuery,
    keyword,
    setKeyword,
    filters,
    setFilters,
    toggleFilter,
    activeFilterCount,
    hasQuery,
    sortBy,
    setSortBy,
    searchResults,
    sortedResults,
    suggestion,
    loading,
    error,
    fetchSearchResults,
  };
}
