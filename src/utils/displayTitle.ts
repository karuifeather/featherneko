/** Which title the user wants shown. 'english' falls back to romaji and vice versa. */
export type TitleLanguage = 'english' | 'romaji';

export const DEFAULT_TITLE_LANGUAGE: TitleLanguage = 'english';

/** A loose bag of every title shape the app deals with. All fields optional. */
export interface TitleSource {
  // AniList
  english?: string | null;
  romaji?: string | null;
  native?: string | null;
  userPreferred?: string | null;
  // Jikan / MAL
  title?: string | TitleSource | null;
  title_english?: string | null;
  title_japanese?: string | null;
  titles?: (string | { type?: string | null; title?: string | null })[] | null;
  // Stored entries / sessions / downloads (we save both going forward)
  titleEnglish?: string | null;
  titleRomaji?: string | null;
  // Fallback string for older stored entries
  name?: string | null;
}

function clean(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/** Extract { english, romaji, other } from any known shape. */
export function extractTitles(src: TitleSource | string | null | undefined): {
  english: string | null;
  romaji: string | null;
  other: string | null;
} {
  if (src == null) return { english: null, romaji: null, other: null };
  if (typeof src === 'string') return { english: null, romaji: null, other: clean(src) };
  const nested = src.title && typeof src.title === 'object' ? extractTitles(src.title) : null;
  const flatTitle = typeof src.title === 'string' ? clean(src.title) : null;
  const typed = (re: RegExp) => {
    const hit = src.titles?.find((t) => typeof t === 'object' && t != null && re.test(t.type ?? ''));
    return typeof hit === 'object' && hit != null ? clean(hit.title) : null;
  };

  const english =
    clean(src.english) ?? clean(src.titleEnglish) ?? clean(src.title_english) ?? typed(/^english$/i) ?? nested?.english ?? null;
  // Jikan's plain `title` is the romaji ("Default") title; stored entries use `title` as a legacy string.
  const hasStructuredRomaji = clean(src.romaji) ?? clean(src.titleRomaji) ?? typed(/^default$/i);
  const isJikan = src.title_english !== undefined || src.title_japanese !== undefined || !!src.titles;
  const romaji = hasStructuredRomaji ?? (isJikan ? flatTitle : null) ?? nested?.romaji ?? null;
  const other =
    clean(src.userPreferred) ??
    (isJikan || hasStructuredRomaji || english ? null : flatTitle) ??
    clean(src.name) ??
    nested?.other ??
    clean(src.native) ??
    clean(src.title_japanese) ??
    typed(/^japanese$/i) ??
    null;
  return { english, romaji, other };
}

/**
 * The single place that decides which title is shown. Preferred language first, then the other
 * language, then any legacy/single string, then native, then `fallback`.
 */
export function getDisplayTitle(
  src: TitleSource | string | null | undefined,
  pref: TitleLanguage = DEFAULT_TITLE_LANGUAGE,
  fallback = ''
): string {
  const { english, romaji, other } = extractTitles(src);
  const ordered = pref === 'romaji' ? [romaji, english] : [english, romaji];
  return ordered[0] ?? ordered[1] ?? other ?? fallback;
}

/** All distinct known title strings (for search/matching), preferred first. */
export function getAllTitles(src: TitleSource | string | null | undefined, pref: TitleLanguage = DEFAULT_TITLE_LANGUAGE): string[] {
  const { english, romaji, other } = extractTitles(src);
  const list = pref === 'romaji' ? [romaji, english, other] : [english, romaji, other];
  return list.filter((v, i, a): v is string => !!v && a.indexOf(v) === i);
}

/** Normalise a saved pref value (anything unknown becomes the default). */
export function normalizeTitleLanguage(v: unknown): TitleLanguage {
  return v === 'romaji' ? 'romaji' : 'english';
}

/**
 * Fields to persist on stored entries (watchlist, continue watching, inbox) so the display
 * language can change later. `title` stays the English-first legacy string for old readers.
 */
export function titleFields(
  src: TitleSource | string | null | undefined,
  fallback = 'Unknown'
): { title: string; titleEnglish?: string; titleRomaji?: string } {
  const { english, romaji } = extractTitles(src);
  const out: { title: string; titleEnglish?: string; titleRomaji?: string } = {
    title: getDisplayTitle(src, 'english', fallback),
  };
  if (english) out.titleEnglish = english;
  if (romaji) out.titleRomaji = romaji;
  return out;
}
