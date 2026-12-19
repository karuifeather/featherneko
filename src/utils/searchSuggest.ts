/**
 * Typo-tolerant title suggestion for search. AniList search is whole-word (no results for
 * "frieran" / "mob psyco"); Kitsu's text search is fuzzy, so one bounded Kitsu request is used
 * to find the intended title, which the caller then re-queries on AniList.
 */

import { fetchWithSourceHealth } from '@/cache/fetchWithSourceHealth';
import { normalizeTitle, pickSuggestion } from '@/utils/searchRanking';

type KitsuTextSearchResponse = {
  data?: {
    attributes?: {
      canonicalTitle?: string | null;
      titles?: Record<string, string | null | undefined> | null;
      abbreviatedTitles?: (string | null)[] | null;
    };
  }[];
};

const MEMO_MAX = 50;
const memo = new Map<string, string | null>();

/** Test hook. */
export function resetSearchSuggestMemoForTests(): void {
  memo.clear();
}

/** Title variant groups from a Kitsu text-search response, in Kitsu relevance order. */
export function kitsuTitleGroups(res: KitsuTextSearchResponse | null | undefined): string[][] {
  return (res?.data ?? []).map((d) => {
    const a = d?.attributes ?? {};
    const t = a.titles ?? {};
    return [a.canonicalTitle, t.en_jp, t.en, t.en_us, ...(a.abbreviatedTitles ?? [])].filter(
      (x): x is string => typeof x === 'string' && x.trim().length > 0
    );
  });
}

/**
 * "Did you mean" title for `query` via Kitsu fuzzy search (one request, memoized in memory),
 * optionally also considering local titles (trending, recent searches). Never throws.
 */
export async function suggestTitle(query: string, localTitles: readonly string[] = []): Promise<string | null> {
  const key = normalizeTitle(query);
  if (!key) return null;
  if (memo.has(key)) return memo.get(key) ?? null;

  let groups: string[][] = [];
  let fetchedOk = false;
  try {
    const url =
      'https://kitsu.io/api/edge/anime' +
      `?filter[text]=${encodeURIComponent(query.trim())}` +
      '&page[limit]=3&fields[anime]=canonicalTitle,titles,abbreviatedTitles';
    const res = await fetchWithSourceHealth<KitsuTextSearchResponse>(url, {
      timeout: 8000,
      source: 'kitsu',
      priority: 'foreground',
    });
    groups = kitsuTitleGroups(res.data);
    fetchedOk = true;
  } catch (err) {
    if (__DEV__) console.warn('Search suggestion (Kitsu) failed:', err);
  }

  const suggestion =
    pickSuggestion(query, groups) ??
    // Local titles only as a stricter fallback (no network).
    pickSuggestion(query, localTitles.map((t) => [t]), 0.75);

  // Cache only answers from a successful lookup, so a transient failure is retried.
  if (fetchedOk) {
    if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value as string);
    memo.set(key, suggestion);
  }
  return suggestion;
}
