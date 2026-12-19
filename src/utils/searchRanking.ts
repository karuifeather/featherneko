/**
 * Pure search helpers: title normalization, typo-tolerant similarity, result re-ranking and
 * "Did you mean" suggestion picking. No network / RN imports (unit-tested).
 */

/** Lowercase, strip diacritics, punctuation to spaces, collapse whitespace. */
export function normalizeTitle(s: string | null | undefined): string {
  if (!s) return '';
  let out = String(s).toLowerCase();
  try {
    out = out.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  } catch {
    /* normalize unsupported: keep as-is */
  }
  return out
    .replace(/[\u00d7]/g, ' ')
    .replace(/[^a-z0-9\u00c0-\uffff]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function tokens(s: string): string[] {
  const n = normalizeTitle(s);
  return n ? n.split(' ') : [];
}

/** Classic Levenshtein edit distance. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array<number>(b.length + 1);
  let cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

function tokenSimilarity(q: string, t: string): number {
  if (q === t) return 1;
  // Partially typed word ("frie" -> "frieren").
  if (q.length >= 3 && t.startsWith(q)) return 0.9;
  return 1 - levenshtein(q, t) / Math.max(q.length, t.length);
}

/**
 * How well `title` covers `query`, 0..1. Each query token is matched to its closest title
 * token (edit distance), weighted by token length so short words ("no") matter less.
 * "frieran" vs "Sousou no Frieren" ~0.86; "mob psyco" vs "Mob Psycho 100" ~0.89.
 */
export function titleSimilarity(query: string, title: string): number {
  const qt = tokens(query);
  const tt = tokens(title);
  if (!qt.length || !tt.length) return 0;
  let sum = 0;
  let weight = 0;
  for (const q of qt) {
    let best = 0;
    for (const t of tt) {
      const s = tokenSimilarity(q, t);
      if (s > best) best = s;
      if (best === 1) break;
    }
    sum += best * q.length;
    weight += q.length;
  }
  return weight ? sum / weight : 0;
}

export interface RankableResult {
  /** All title variants (english, romaji, native, synonyms). */
  titles?: (string | null | undefined)[] | null;
  title?: string | null;
  format?: string | null;
  popularity?: number | null;
}

/**
 * 0 = exact title match, 1 = some title variant contains every query token as a whole word
 * (prefix match or not, e.g. "Zoku Natsume Yuujinchou"), 2 = anything else.
 */
export function matchTier(query: string, titles: (string | null | undefined)[]): 0 | 1 | 2 {
  const q = normalizeTitle(query);
  if (!q) return 2;
  const qTokens = q.split(' ');
  let tier: 0 | 1 | 2 = 2;
  for (const raw of titles) {
    const t = normalizeTitle(raw);
    if (!t) continue;
    if (t === q) return 0;
    const words = new Set(t.split(' '));
    if (qTokens.every((w) => words.has(w))) tier = 1;
  }
  return tier;
}

/** True when some title variant starts with the query at a word boundary. */
function hasPrefixMatch(query: string, titles: (string | null | undefined)[]): boolean {
  const q = normalizeTitle(query);
  return !!q && titles.some((raw) => normalizeTitle(raw).startsWith(q + ' '));
}

/** TV > TV_SHORT / MOVIE / ONA > OVA / SPECIAL / MUSIC > unknown. */
export function formatRank(format: string | null | undefined): number {
  switch ((format ?? '').toUpperCase()) {
    case 'TV':
      return 0;
    case 'TV_SHORT':
    case 'MOVIE':
    case 'ONA':
      return 1;
    case 'OVA':
    case 'SPECIAL':
    case 'MUSIC':
      return 2;
    default:
      return 3;
  }
}

function titlesOf(r: RankableResult): (string | null | undefined)[] {
  const list = Array.isArray(r.titles) ? r.titles : [];
  return list.length ? list : [r.title];
}

/**
 * Re-rank search results for a text query: exact title matches (any variant) first, then
 * titles containing every query token; within that tier prefer main formats (TV first), then
 * prefix matches, then popularity. Weaker matches keep the API's relevance (SEARCH_MATCH) order. Stable; does
 * not mutate the input.
 */
export function rankSearchResults<T extends RankableResult>(items: readonly T[], query: string): T[] {
  if (!normalizeTitle(query) || items.length < 2) return [...items];
  return items
    .map((item, index) => ({
      item,
      index,
      tier: matchTier(query, titlesOf(item)),
      prefix: hasPrefixMatch(query, titlesOf(item)) ? 0 : 1,
    }))
    .sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.tier < 2) {
        const f = formatRank(a.item.format) - formatRank(b.item.format);
        if (f !== 0) return f;
        if (a.prefix !== b.prefix) return a.prefix - b.prefix;
        const p = (b.item.popularity ?? 0) - (a.item.popularity ?? 0);
        if (p !== 0) return p;
      }
      return a.index - b.index;
    })
    .map((x) => x.item);
}

/** Minimum similarity for a title to be offered as "Did you mean". */
export const SUGGESTION_MIN_SIMILARITY = 0.6;

/**
 * Score bonus for a title that starts with the query ("frie" -> "Frieren: Beyond Journey's End").
 * Token similarity gives any word prefix the same score, so without this "Isshuukan Friends"
 * ties with "Sousou no Frieren" and source order decides. Larger than several groups' order penalty.
 */
const TITLE_PREFIX_BONUS = 0.08;

/**
 * Pick a "Did you mean" title for `query` from candidate groups (in source-relevance order;
 * each group = one show's title variants). Returns the best-covering variant, or null when
 * nothing is similar enough or the best is the query itself. Titles starting with the query
 * are preferred over mid-title word matches; earlier groups win near-ties.
 */
export function pickSuggestion(
  query: string,
  groups: readonly (readonly (string | null | undefined)[])[],
  minSimilarity = SUGGESTION_MIN_SIMILARITY
): string | null {
  const q = normalizeTitle(query);
  if (!q) return null;
  let best: { title: string; score: number } | null = null;
  groups.forEach((group, gi) => {
    for (const raw of group) {
      if (!raw || !normalizeTitle(raw)) continue;
      const sim = titleSimilarity(q, raw);
      if (sim < minSimilarity) continue;
      const titlePrefix = q.length >= 3 && normalizeTitle(raw).startsWith(q);
      const score = sim + (titlePrefix ? TITLE_PREFIX_BONUS : 0) - gi * 0.02;
      if (!best || score > best.score) best = { title: raw.trim(), score };
    }
  });
  const picked = best as { title: string; score: number } | null;
  if (!picked || normalizeTitle(picked.title) === q) return null;
  return picked.title;
}

/** Results are considered sparse (worth a typo-recovery attempt) below this count. */
export const SPARSE_RESULT_COUNT = 3;

/** Whether a text query should trigger typo recovery. */
export function shouldAttemptTypoRecovery(query: string, resultCount: number): boolean {
  return normalizeTitle(query).replace(/ /g, '').length >= 3 && resultCount < SPARSE_RESULT_COUNT;
}
