import { GENRES, MATURE_GENRES } from '@/constants/genres';
import { useState, useMemo } from 'react';
import { View, Keyboard } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDispatch, useSelector } from 'react-redux';
import { useTrendingSuggestions } from '@/metadata';
import ErrorMessage from '@/components/error-message';
import { useEdgeToEdgeInsets } from '@/hooks/useEdgeToEdgeInsets';
import { useThemeColors } from '@/hooks/useThemeColors';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';
import { useAnimeSearch } from '@/hooks/useAnimeSearch';
import { SearchResultSkeleton } from '@/components/ui/skeleton';
import type { RootState } from '@/state/store';
import { addRecentSearch } from '@/state/searchHistorySlice';
import { titleFields } from '@/utils/displayTitle';
import type { TrendingItem } from '@/components/search/search-model';
import { SearchBar } from '@/components/search/search-bar';
import { ActiveFilterChips } from '@/components/search/active-filter-chips';
import { SearchSortBar } from '@/components/search/search-sort-bar';
import { SearchDiscovery } from '@/components/search/search-discovery';
import { SearchResultsList } from '@/components/search/search-results-list';
import { SearchFilterSheet } from '@/components/search/search-filter-sheet';

const EMPTY_RECENT: string[] = [];
const EMPTY_TRENDING: TrendingItem[] = [];

/**
 * Search tab: search-as-you-type with filters and sort. Before a query it shows recent
 * searches, trending and genres. State and fetching live in useAnimeSearch; the pieces in
 * src/components/search.
 */
export default function SearchResultsScreen() {
  const dispatch = useDispatch();
  const insets = useSafeAreaInsets();
  const { bg } = useThemeColors();
  const dt = useDisplayTitle();
  const recent = useSelector((s: RootState) => s.searchHistory?.recent ?? EMPTY_RECENT);
  // Ecchi is not adult on AniList (isAdult:false), so it plays through the normal providers; it is
  // only offered as a genre when Mature content is on.
  const mature = useSelector((s: RootState) => s.settings?.matureContent === true);
  const genres = useMemo(() => (mature ? [...GENRES, ...MATURE_GENRES] : GENRES), [mature]);
  const [sheetOpen, setSheetOpen] = useState(false);

  // Trending suggestions: persistent cache (~1 h soft), SWR.
  const trendingMedia = useTrendingSuggestions();
  const trending = useMemo<TrendingItem[]>(
    () =>
      trendingMedia.length
        ? trendingMedia.map((m) => ({ mal_id: m.malId, ...titleFields(m.title, 'Untitled'), image: m.coverImage ?? '' }))
        : EMPTY_TRENDING,
    [trendingMedia]
  );

  // Local titles for offline "Did you mean" fallback.
  const localTitles = useMemo(() => [...trending.map((t) => dt(t)), ...recent], [trending, recent, dt]);

  const {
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
  } = useAnimeSearch(localTitles);

  const submit = (q?: string) => {
    const value = (q ?? searchQuery).trim();
    Keyboard.dismiss();
    if (!value) return;
    setSearchQuery(value);
    setKeyword(value);
    dispatch(addRecentSearch(value));
  };

  const { tabBarHeight } = useEdgeToEdgeInsets();
  const searchBarTotalHeight = insets.top + 84;
  const contentTopOffset = searchBarTotalHeight + 8;

  return (
    <View style={{ flex: 1 }} className={bg}>
      <SearchBar
        topInset={insets.top}
        query={searchQuery}
        onChangeQuery={setSearchQuery}
        onSubmit={() => submit()}
        onClear={() => {
          setSearchQuery('');
          setKeyword('');
        }}
        activeFilterCount={activeFilterCount}
        onOpenFilters={() => setSheetOpen(true)}
      />

      {/* Content area */}
      <View style={{ flex: 1, paddingTop: contentTopOffset }}>
        <ActiveFilterChips filters={filters} onRemove={(key) => setFilters((cur) => ({ ...cur, [key]: null }))} />

        {hasQuery && !loading && searchResults.length > 0 && <SearchSortBar sortBy={sortBy} onChange={setSortBy} />}

        {!hasQuery ? (
          <SearchDiscovery
            recent={recent}
            trending={trending}
            genres={genres}
            bottomPadding={tabBarHeight + 32}
            onSearch={submit}
            onBrowseGenre={(g) => setFilters((f) => ({ ...f, genre: g }))}
          />
        ) : loading ? (
          <View style={{ flex: 1, padding: 16 }}>
            <SearchResultSkeleton />
            <SearchResultSkeleton />
            <SearchResultSkeleton />
            <SearchResultSkeleton />
          </View>
        ) : error ? (
          <View className={`flex-1 p-4 ${bg}`}>
            <ErrorMessage message={error} onRetry={fetchSearchResults} />
          </View>
        ) : (
          <SearchResultsList
            results={sortedResults}
            keyword={keyword}
            suggestion={suggestion}
            bottomPadding={tabBarHeight + 32}
            onSearch={submit}
          />
        )}
      </View>

      <SearchFilterSheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        bottomInset={insets.bottom}
        genres={genres}
        filters={filters}
        onToggleFilter={toggleFilter}
        sortBy={sortBy}
        onSortChange={setSortBy}
        onReset={() => {
          setFilters({});
          setSortBy('relevance');
        }}
      />
    </View>
  );
}
