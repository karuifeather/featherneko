import { GENRES, MATURE_GENRES } from '@/constants/genres';
import { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Modal,
  Pressable,
  Keyboard,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDispatch, useSelector } from 'react-redux';
import { anilistGraphql } from '@/cache/anilistGraphql';
import { cachedQuery, useCachedQuery } from '@/cache/query';
import { normalizeSearchKey } from '@/cache/utils/discoveryKeys';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faSearch, faSliders, faXmark, faClockRotateLeft } from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';
import ErrorMessage from '@/components/error-message';
import { useEdgeToEdgeInsets } from '@/hooks/useEdgeToEdgeInsets';
import { useThemeColors } from '@/hooks/useThemeColors';
import { SmartTitle } from '@/components/smart-title';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { SearchResultSkeleton } from '@/components/ui/skeleton';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';
import { ACCENT } from '@/constants/colors';
import type { RootState } from '@/state/store';
import { addRecentSearch, removeRecentSearch, clearRecentSearches } from '@/state/searchHistorySlice';
import {
  buildSearchVariables,
  countActiveFilters,
  formatLabel,
  plainText,
  type SearchFilters,
} from '@/utils/animeUi';
import { rankSearchResults, shouldAttemptTypoRecovery } from '@/utils/searchRanking';
import { suggestTitle } from '@/utils/searchSuggest';
import { titleFields } from '@/utils/displayTitle';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';

const SEARCH_DEBOUNCE_MS = 350;

const ANILIST_SEARCH_QUERY = `
  query (
    $search: String, $perPage: Int, $sort: [MediaSort],
    $seasonYear: Int, $season: MediaSeason, $format: MediaFormat,
    $status: MediaStatus, $genre: String
  ) {
    Page(page: 1, perPage: $perPage) {
      media(
        search: $search, type: ANIME, sort: $sort, isAdult: false,
        seasonYear: $seasonYear, season: $season, format: $format,
        status: $status, genre: $genre
      ) {
        id
        idMal
        title { english romaji native }
        synonyms
        coverImage { large }
        description(asHtml: false)
        averageScore
        episodes
        popularity
        format
        seasonYear
        startDate { year }
      }
    }
  }
`;

const TRENDING_QUERY = `
  query {
    Page(page: 1, perPage: 12) {
      media(sort: TRENDING_DESC, type: ANIME, isAdult: false) {
        idMal
        title { english romaji }
        coverImage { large }
      }
    }
  }
`;

interface SearchResultItem {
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

interface TrendingItem {
  mal_id: number;
  title: string;
  titleEnglish?: string;
  titleRomaji?: string;
  image: string;
}

const SEASONS = ['WINTER', 'SPRING', 'SUMMER', 'FALL'];
const FORMATS = ['TV', 'MOVIE', 'OVA', 'ONA', 'SPECIAL'];
const STATUSES: { key: string; label: string }[] = [
  { key: 'RELEASING', label: 'Airing' },
  { key: 'FINISHED', label: 'Finished' },
  { key: 'NOT_YET_RELEASED', label: 'Upcoming' },
];
const cap = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

/** Tokenized accent tint for selected pills (ACCENT.primary #4a7c7c @ ~0.2 alpha). */
const ACCENT_PILL_TINT = 'rgba(74,124,124,0.2)';

type SortOption = 'relevance' | 'score' | 'title' | 'popularity';

const EMPTY_RECENT: string[] = [];
const EMPTY_TRENDING: TrendingItem[] = [];

export default function SearchResultsScreen() {
  const router = useRouter();
  const dispatch = useDispatch();
  const insets = useSafeAreaInsets();
  const { bg, text, textSecondary, hex } = useThemeColors();
  const dt = useDisplayTitle();
  const recent = useSelector((s: RootState) => s.searchHistory?.recent ?? EMPTY_RECENT);
  // Ecchi is not adult on AniList (isAdult:false), so it plays through the normal providers; it is
  // only offered as a genre when Mature content is on.
  const mature = useSelector((s: RootState) => s.settings?.matureContent === true);
  const genres = useMemo(() => (mature ? [...GENRES, ...MATURE_GENRES] : GENRES), [mature]);

  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  /** Typo recovery: `applied` = results shown are for `title`, else a tappable hint. */
  const [suggestion, setSuggestion] = useState<{ title: string; applied: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [keyword, setKeyword] = useState('');
  const [filters, setFilters] = useState<SearchFilters>({});
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('relevance');
  const requestIdRef = useRef(0);

  const activeFilterCount = countActiveFilters(filters);
  const hasQuery = keyword.length > 0 || activeFilterCount > 0;

  // Search-as-you-type: debounce typing into `keyword`.
  useEffect(() => {
    const t = setTimeout(() => setKeyword(searchQuery.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Trending suggestions: persistent cache (~1 h soft), SWR.
  const trendingQuery = useCachedQuery<TrendingItem[]>(
    'ANILIST_TRENDING_SUGGEST',
    'trending',
    async () => {
      const data = await anilistGraphql<any>(TRENDING_QUERY, undefined, 'ANILIST_TRENDING_SUGGEST');
      return (data?.data?.Page?.media ?? [])
        .filter((m: { idMal?: number | null }) => m.idMal != null)
        .map((m: { idMal: number; title?: { english?: string; romaji?: string }; coverImage?: { large?: string } }) => ({
          mal_id: m.idMal,
          ...titleFields(m.title, 'Untitled'),
          image: m.coverImage?.large ?? '',
        }));
    }
  );
  const trending = trendingQuery.data ?? EMPTY_TRENDING;

  // Local titles for offline "Did you mean" fallback; a ref so loading them never refetches.
  const localTitlesRef = useRef<string[]>([]);
  localTitlesRef.current = useMemo(() => [...trending.map((t) => dt(t)), ...recent], [trending, recent, dt]);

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
      type Media = {
        id: number;
        idMal?: number | null;
        title?: { english?: string | null; romaji?: string | null; native?: string | null };
        synonyms?: (string | null)[] | null;
        coverImage?: { large?: string | null };
        description?: string | null;
        averageScore?: number | null;
        episodes?: number | null;
        popularity?: number | null;
        format?: string | null;
        seasonYear?: number | null;
        startDate?: { year?: number | null } | null;
      };
      // In-memory per-query memo (~10 min); key is normalized query + filters.
      const runSearch = async (q: string) =>
        (await cachedQuery<SearchResultItem[]>('ANILIST_SEARCH', normalizeSearchKey(q, filters), async () => {
          const data = await anilistGraphql<any>(ANILIST_SEARCH_QUERY, buildSearchVariables(q, filters), 'ANILIST_SEARCH');
          return ((data?.data?.Page?.media ?? []) as Media[])
            .filter((m) => m.idMal != null)
            .map((m) => ({
              mal_id: m.idMal as number,
              ...titleFields(m.title, 'Untitled'),
              titles: [m.title?.english, m.title?.romaji, m.title?.native, ...(m.synonyms ?? [])].filter(
                (t): t is string => !!t
              ),
              synopsis: m.description ? plainText(m.description) : undefined,
              score: m.averageScore != null ? Number((m.averageScore / 10).toFixed(1)) : null, // 10-point; render with toFixed(1)
              episodes: m.episodes ?? null,
              popularity: m.popularity ?? null,
              year: m.seasonYear ?? m.startDate?.year ?? null,
              format: m.format ?? null,
              image: m.coverImage?.large ?? '',
            }));
        })) ?? [];

      let results = rankSearchResults(await runSearch(keyword), keyword);
      let nextSuggestion: { title: string; applied: boolean } | null = null;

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

  const pill = (active: boolean) => ({
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: 'center' as const,
    borderRadius: RADIUS.sm,
    backgroundColor: active ? ACCENT.primary : hex.elevated,
    borderWidth: 1,
    borderColor: active ? ACCENT.primary : hex.border,
  });
  const pillText = (active: boolean) => ({
    fontSize: 13,
    fontWeight: '600' as const,
    color: active ? ACCENT.primaryForeground : hex.textSecondary,
  });

  const setFilter = <K extends keyof SearchFilters>(k: K, v: SearchFilters[K]) =>
    setFilters((f) => ({ ...f, [k]: f[k] === v ? null : v }));

  const years = useMemo(() => {
    const y = new Date().getFullYear() + 1;
    return Array.from({ length: 30 }, (_, i) => y - i);
  }, []);

  const filterLabels: { key: keyof SearchFilters; label: string }[] = (
    [
      filters.year ? { key: 'year', label: String(filters.year) } : null,
      filters.season ? { key: 'season', label: cap(filters.season) } : null,
      filters.format ? { key: 'format', label: formatLabel(filters.format) ?? filters.format } : null,
      filters.status
        ? { key: 'status', label: STATUSES.find((s) => s.key === filters.status)?.label ?? filters.status }
        : null,
      filters.genre ? { key: 'genre', label: filters.genre } : null,
    ] as ({ key: keyof SearchFilters; label: string } | null)[]
  ).filter(Boolean) as { key: keyof SearchFilters; label: string }[];

  const sectionTitle = (t: string) => (
    <Text
      className={text}
      style={{ fontSize: TYPOGRAPHY.sectionTitle.fontSize, fontWeight: TYPOGRAPHY.sectionTitle.fontWeight }}
    >
      {t}
    </Text>
  );

  const renderSheetGroup = (
    title: string,
    options: { key: string | number; label: string }[],
    field: keyof SearchFilters
  ) => (
    <View style={{ marginBottom: 14 }}>
      <Text style={{ color: hex.textSecondary, fontSize: 12, fontWeight: '600', marginBottom: 8, paddingHorizontal: 16 }}>
        {title}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 16 }}>
        {options.map((o) => {
          const active = filters[field] === o.key;
          return (
            <TouchableOpacity
              key={String(o.key)}
              onPress={() => setFilter(field, o.key as never)}
              style={pill(active)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
            >
              <Text style={pillText(active)}>{o.label}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <View style={{ flex: 1 }} className={bg}>
      {/* Search bar */}
      <View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 0,
          zIndex: 10,
          paddingTop: insets.top,
          paddingHorizontal: 16,
          paddingVertical: 10,
          backgroundColor: hex.surface,
          borderBottomWidth: 1,
          borderBottomColor: hex.border,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <View
          style={{
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            borderRadius: 12,
            paddingHorizontal: 14,
            height: 52,
            backgroundColor: hex.elevated,
            borderWidth: 1,
            borderColor: isFocused ? ACCENT.primary : hex.border,
          }}
        >
          <FontAwesomeIcon icon={faSearch} size={16} color={isFocused ? ACCENT.primary : hex.textTertiary} />
          <TextInput
            style={{ flex: 1, color: hex.text, marginLeft: 10, fontSize: 16 }}
            placeholder="Search anime by title..."
            placeholderTextColor={hex.textTertiary}
            value={searchQuery}
            onChangeText={setSearchQuery}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setIsFocused(false)}
            onSubmitEditing={() => submit()}
            returnKeyType="search"
            autoCorrect={false}
            accessibilityLabel="Search anime"
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity
              onPress={() => {
                setSearchQuery('');
                setKeyword('');
              }}
              hitSlop={10}
              accessibilityLabel="Clear search"
              accessibilityRole="button"
            >
              <FontAwesomeIcon icon={faXmark} size={16} color={hex.textTertiary} />
            </TouchableOpacity>
          )}
        </View>
        <TouchableOpacity
          onPress={() => setSheetOpen(true)}
          style={{
            width: 52,
            height: 52,
            borderRadius: 12,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: activeFilterCount > 0 ? ACCENT.primary : hex.elevated,
            borderWidth: 1,
            borderColor: activeFilterCount > 0 ? ACCENT.primary : hex.border,
          }}
          accessibilityLabel={`Filters${activeFilterCount ? `, ${activeFilterCount} active` : ''}`}
          accessibilityRole="button"
        >
          <FontAwesomeIcon icon={faSliders} size={16} color={activeFilterCount > 0 ? '#fff' : hex.textSecondary} />
          {activeFilterCount > 0 && (
            <View
              style={{
                position: 'absolute',
                top: 4,
                right: 4,
                minWidth: 16,
                height: 16,
                borderRadius: 8,
                backgroundColor: '#fff',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontSize: 10, fontWeight: '800', color: ACCENT.primary }}>{activeFilterCount}</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>

      {/* Content area */}
      <View style={{ flex: 1, paddingTop: contentTopOffset }}>
        {/* Active filter chips */}
        {filterLabels.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0 }}
            contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingVertical: 8 }}
          >
            {filterLabels.map((f) => (
              <TouchableOpacity
                key={f.key}
                onPress={() => setFilters((cur) => ({ ...cur, [f.key]: null }))}
                style={[pill(true), { flexDirection: 'row', alignItems: 'center', gap: 6 }]}
                accessibilityLabel={`Remove filter ${f.label}`}
                accessibilityRole="button"
              >
                <Text style={pillText(true)}>{f.label}</Text>
                <FontAwesomeIcon icon={faXmark} size={10} color={ACCENT.primary} />
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        {/* Sort pills */}
        {hasQuery && !loading && searchResults.length > 0 && (
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8 }}>
            <Text
              style={{
                fontSize: 11,
                fontWeight: '600',
                color: hex.textTertiary,
                textTransform: 'uppercase',
                letterSpacing: 0.5,
                marginRight: 8,
              }}
            >
              Sort
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4 }}>
              {(['relevance', 'score', 'title', 'popularity'] as SortOption[]).map((opt) => (
                <TouchableOpacity
                  key={opt}
                  onPress={() => setSortBy(opt)}
                  hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                  style={pill(sortBy === opt)}
                  accessibilityLabel={`Sort by ${opt}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: sortBy === opt }}
                >
                  <Text style={pillText(sortBy === opt)}>{opt.charAt(0).toUpperCase() + opt.slice(1)}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        {!hasQuery ? (
          /* Discovery state: recents, trending, genres */
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingTop: 12, paddingBottom: tabBarHeight + 32 }}
          >
            {recent.length > 0 && (
              <View style={{ marginBottom: 24 }}>
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    paddingHorizontal: 16,
                    marginBottom: 8,
                  }}
                >
                  {sectionTitle('Recent searches')}
                  <TouchableOpacity onPress={() => dispatch(clearRecentSearches())} hitSlop={10} accessibilityRole="button">
                    <Text style={{ color: ACCENT.primary, fontSize: 13, fontWeight: '600' }}>Clear</Text>
                  </TouchableOpacity>
                </View>
                {recent.map((q) => (
                  <TouchableOpacity
                    key={q}
                    onPress={() => submit(q)}
                    style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 11 }}
                    accessibilityRole="button"
                    accessibilityLabel={`Search ${q}`}
                  >
                    <FontAwesomeIcon icon={faClockRotateLeft} size={14} color={hex.textTertiary} />
                    <Text className={text} style={{ flex: 1, marginLeft: 12, fontSize: 15 }} numberOfLines={1}>
                      {q}
                    </Text>
                    <TouchableOpacity
                      onPress={() => dispatch(removeRecentSearch(q))}
                      hitSlop={12}
                      accessibilityLabel={`Remove ${q} from recent searches`}
                      accessibilityRole="button"
                    >
                      <FontAwesomeIcon icon={faXmark} size={14} color={hex.textTertiary} />
                    </TouchableOpacity>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {trending.length > 0 && (
              <View style={{ marginBottom: 24 }}>
                <View style={{ paddingHorizontal: 16, marginBottom: 10 }}>{sectionTitle('Trending now')}</View>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 12, paddingHorizontal: 16 }}
                >
                  {trending.map((t) => (
                    <TouchableOpacity
                      key={t.mal_id}
                      onPress={() => router.push(`/(root)/anime/details/${t.mal_id}`)}
                      activeOpacity={0.9}
                      style={{ width: 104 }}
                      accessibilityRole="button"
                      accessibilityLabel={`${dt(t)}. Double tap to open.`}
                    >
                      <ImageWithFallback
                        source={{ uri: t.image }}
                        style={{ width: 104, height: 156, borderRadius: RADIUS.poster }}
                        resizeMode="cover"
                        fadeInDuration={250}
                      />
                      <Text className={text} numberOfLines={2} style={{ fontSize: 12, fontWeight: '600', marginTop: 6, lineHeight: 16 }}>
                        {dt(t)}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            )}

            <View style={{ paddingHorizontal: 16 }}>
              {sectionTitle('Browse by genre')}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                {genres.map((g) => (
                  <TouchableOpacity
                    key={g}
                    onPress={() => setFilters((f) => ({ ...f, genre: g }))}
                    style={{
                      paddingHorizontal: 14,
                      paddingVertical: 8,
                      borderRadius: RADIUS.button,
                      backgroundColor: hex.elevated,
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Browse ${g}`}
                  >
                    <Text style={{ color: hex.text, fontSize: 13, fontWeight: '500' }}>{g}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          </ScrollView>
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
          <FlatList
            data={sortedResults}
            keyboardShouldPersistTaps="handled"
            keyExtractor={(item) => `search-${item.mal_id}`}
            contentContainerStyle={{ padding: 16, paddingBottom: tabBarHeight + 32, flexGrow: 1 }}
            ListHeaderComponent={
              sortedResults.length > 0 ? (
                <View style={{ marginBottom: 16 }}>
                  {suggestion?.applied && (
                    <Text style={{ fontSize: 14, color: hex.textSecondary, marginBottom: 8 }}>
                      No matches for &quot;{keyword}&quot;. Showing results for{' '}
                      <Text style={{ color: ACCENT.primary, fontWeight: '600' }}>{suggestion.title}</Text>
                    </Text>
                  )}
                  {suggestion && !suggestion.applied && (
                    <TouchableOpacity
                      onPress={() => submit(suggestion.title)}
                      accessibilityRole="button"
                      accessibilityLabel={`Did you mean ${suggestion.title}? Search for it`}
                      style={{ marginBottom: 8 }}
                    >
                      <Text style={{ fontSize: 14, color: hex.textSecondary }}>
                        Did you mean{' '}
                        <Text style={{ color: ACCENT.primary, fontWeight: '600' }}>{suggestion.title}</Text>?
                      </Text>
                    </TouchableOpacity>
                  )}
                  <Text className={textSecondary} style={{ fontSize: 13 }}>
                    {sortedResults.length} result{sortedResults.length !== 1 ? 's' : ''}
                    {keyword ? ` for "${suggestion?.applied ? suggestion.title : keyword}"` : ''}
                  </Text>
                </View>
              ) : undefined
            }
            ListEmptyComponent={
              <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 48 }}>
                <View
                  style={{
                    width: 72,
                    height: 72,
                    borderRadius: 36,
                    backgroundColor: hex.elevated,
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginBottom: 20,
                  }}
                >
                  <FontAwesomeIcon icon={faSearch} size={32} color={hex.textTertiary} />
                </View>
                <Text style={{ fontSize: TYPOGRAPHY.screenTitle.fontSize, fontWeight: '600', color: hex.text }}>
                  No results found
                </Text>
                <Text style={{ fontSize: 14, color: hex.textSecondary, marginTop: 8, textAlign: 'center' }}>
                  Try a different search term or remove some filters.
                </Text>
              </View>
            }
            renderItem={({ item }) => {
              const meta = [
                item.year ? String(item.year) : null,
                formatLabel(item.format),
                item.episodes ? `${item.episodes} ep` : null,
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <TouchableOpacity
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    if (keyword) dispatch(addRecentSearch(keyword));
                    router.push(`/(root)/anime/details/${item.mal_id}`);
                  }}
                  activeOpacity={0.85}
                  style={{
                    flexDirection: 'row',
                    padding: 10,
                    backgroundColor: hex.surface,
                    borderRadius: RADIUS.card,
                    marginBottom: 8,
                    overflow: 'hidden',
                  }}
                  accessibilityLabel={`${dt(item)}. Double tap to open.`}
                  accessibilityRole="button"
                >
                  <View style={{ position: 'relative' }}>
                    <ImageWithFallback
                      source={{ uri: item.image }}
                      style={{ width: 80, height: 114, borderRadius: RADIUS.poster }}
                      resizeMode="cover"
                      fadeInDuration={250}
                    />
                    {item.score != null && (
                      <View
                        style={{
                          position: 'absolute',
                          bottom: 3,
                          left: 3,
                          backgroundColor: 'rgba(0,0,0,0.8)',
                          borderRadius: 3,
                          paddingHorizontal: 5,
                          paddingVertical: 1,
                        }}
                      >
                        <Text style={{ color: '#fff', fontSize: 10, fontWeight: '700' }}>★ {item.score.toFixed(1)}</Text>
                      </View>
                    )}
                  </View>
                  <View style={{ flex: 1, marginLeft: 10, minWidth: 0, justifyContent: 'center' }}>
                    <SmartTitle title={dt(item)} maxLines={2} className={`${text} font-semibold`} expandable={false} />
                    {meta ? (
                      <Text style={{ marginTop: 3, fontSize: 12, color: hex.textSecondary }} numberOfLines={1}>
                        {meta}
                      </Text>
                    ) : null}
                    <Text
                      className={textSecondary}
                      numberOfLines={2}
                      ellipsizeMode="tail"
                      style={{ marginTop: 4, fontSize: 12, lineHeight: 17 }}
                    >
                      {item.synopsis || 'No synopsis available.'}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            }}
          />
        )}
      </View>

      {/* Filter bottom sheet */}
      <Modal visible={sheetOpen} transparent animationType="slide" onRequestClose={() => setSheetOpen(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' }} onPress={() => setSheetOpen(false)}>
          <Pressable
            style={{
              backgroundColor: hex.surface,
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
              paddingTop: 16,
              paddingBottom: insets.bottom + 16,
              maxHeight: '85%',
            }}
            onPress={() => {}}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingHorizontal: 16,
                marginBottom: 14,
              }}
            >
              {sectionTitle('Filters')}
              <TouchableOpacity onPress={() => { setFilters({}); setSortBy('relevance'); }} hitSlop={10} accessibilityRole="button">
                <Text style={{ color: ACCENT.primary, fontSize: 13, fontWeight: '600' }}>Reset</Text>
              </TouchableOpacity>
            </View>
            <ScrollView>
              <View style={{ marginBottom: 14 }}>
                <Text style={{ color: hex.textSecondary, fontSize: 12, fontWeight: '600', marginBottom: 8, paddingHorizontal: 16 }}>
                  Sort by
                </Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 16 }}>
                  {(['relevance', 'score', 'title', 'popularity'] as SortOption[]).map((opt) => (
                    <TouchableOpacity
                      key={opt}
                      onPress={() => setSortBy(opt)}
                      style={pill(sortBy === opt)}
                      accessibilityRole="button"
                      accessibilityLabel={`Sort by ${opt}`}
                      accessibilityState={{ selected: sortBy === opt }}
                    >
                      <Text style={pillText(sortBy === opt)}>{opt.charAt(0).toUpperCase() + opt.slice(1)}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
              {renderSheetGroup('Genre', genres.map((g) => ({ key: g, label: g })), 'genre')}
              {renderSheetGroup('Year', years.map((y) => ({ key: y, label: String(y) })), 'year')}
              {renderSheetGroup('Season', SEASONS.map((s) => ({ key: s, label: cap(s) })), 'season')}
              {renderSheetGroup('Format', FORMATS.map((f) => ({ key: f, label: formatLabel(f) ?? f })), 'format')}
              {renderSheetGroup('Status', STATUSES, 'status')}
            </ScrollView>
            <TouchableOpacity
              onPress={() => setSheetOpen(false)}
              style={{
                marginHorizontal: 16,
                marginTop: 8,
                paddingVertical: 14,
                borderRadius: RADIUS.button,
                backgroundColor: ACCENT.primary,
                alignItems: 'center',
              }}
              accessibilityRole="button"
            >
              <Text style={{ color: '#fff', fontSize: 15, fontWeight: '700' }}>Show results</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
