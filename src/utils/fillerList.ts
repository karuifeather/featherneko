/**
 * Filler / canon episode guide from animefillerlist.com (AFL), keyed by AniList id.
 *
 * - AFL numbers episodes absolutely (same numbering as Kitsu / ani.zip, checked for Detective
 *   Conan at eps 1, 100, 500, 1000, 1200), so an AFL number is the app's episode number.
 * - AFL has no id mapping and its /shows index pairs some names with the wrong slug, so a slug
 *   is guessed from the series' titles and only accepted when its air dates agree with ani.zip
 *   (or, without ani.zip dates, when episode 1 aired within a month of AniList's start date).
 * - Fails silently: no data means no badges and plain +1 "next episode" behaviour.
 */

import { cachedQuery } from '@/cache/query/cachedQuery';
import { fetched, type QueryFetcher } from '@/cache/query/types';
import { runSourceRequest } from '@/cache/net/sourceRequest';
import { directRequestFull } from '@/utils/direct/http';
import { fetchAniZipMappings } from '@/utils/direct/match';
import type { AniZipMappingData } from '@/utils/direct/types';

/** c = manga canon, a = anime canon, m = mixed canon/filler, f = filler, - = unknown. */
export type EpisodeKindCode = 'c' | 'a' | 'm' | 'f' | '-';
export type EpisodeKind = 'canon' | 'anime-canon' | 'mixed' | 'filler';

export interface FillerGuide {
  /** AFL slug, or null when the series has no (verifiable) AFL page. */
  slug: string | null;
  /** Kind of episode N at index N-1 (EpisodeKindCode chars). Empty when slug is null. */
  kinds: string;
}

export interface FillerAnimeInput {
  id?: number | null;
  idMal?: number | null;
  title?: { english?: string | null; romaji?: string | null } | null;
  synonyms?: string[] | null;
  episodes?: number | null;
  status?: string | null;
  format?: string | null;
  startDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
  nextAiringEpisode?: { episode?: number | null } | null;
}

const AFL_BASE = 'https://www.animefillerlist.com/shows/';
const NS = 'FILLER_GUIDE';
const MAX_CANDIDATES = 4;
const DAY_MS = 24 * 60 * 60 * 1000;
const FOUND_FINISHED_TTL_MS = 60 * DAY_MS;
const FOUND_AIRING_TTL_MS = 7 * DAY_MS;
const MISSING_TTL_MS = 30 * DAY_MS;

// ---------------------------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------------------------

function classToCode(cls: string): EpisodeKindCode {
  switch (cls) {
    case 'manga_canon':
      return 'c';
    case 'anime_canon':
      return 'a';
    case 'mixed_canon/filler':
      return 'm';
    case 'filler':
      return 'f';
    default:
      return '-';
  }
}

export interface FillerRow {
  number: number;
  code: EpisodeKindCode;
  /** YYYY-MM-DD or null. */
  date: string | null;
}

/** Parse the episode table of an AFL show page. Tolerates garbage (returns []). */
export function parseFillerListPage(html: string): FillerRow[] {
  if (typeof html !== 'string' || !html) return [];
  const rows: FillerRow[] = [];
  const re = /<tr class="([^"\s]+)[^"]*"[^>]*\bid="eps-(\d+)"[^>]*>([\s\S]*?)<\/tr>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const number = Number(m[2]);
    if (!Number.isInteger(number) || number < 1 || number > 20000) continue;
    const date = /<td class="Date">\s*(\d{4}-\d{2}-\d{2})/.exec(m[3])?.[1] ?? null;
    rows.push({ number, code: classToCode(m[1]), date });
  }
  return rows;
}

/** Compact per-episode kinds string (index N-1 = episode N). */
export function buildKinds(rows: FillerRow[]): string {
  let max = 0;
  for (const r of rows) if (r.number > max) max = r.number;
  const out: string[] = new Array(max).fill('-');
  for (const r of rows) out[r.number - 1] = r.code;
  return out.join('');
}

export function kindAt(kinds: string | null | undefined, episode: number): EpisodeKind | null {
  if (!kinds || !Number.isInteger(episode) || episode < 1) return null;
  switch (kinds[episode - 1]) {
    case 'c':
      return 'canon';
    case 'a':
      return 'anime-canon';
    case 'm':
      return 'mixed';
    case 'f':
      return 'filler';
    default:
      return null;
  }
}

export const isFillerEpisode = (kinds: string | null | undefined, episode: number): boolean =>
  kindAt(kinds, episode) === 'filler';

/**
 * First episode after `current` that is not pure filler (mixed canon/filler is kept: it has
 * story). Episodes past the end of the guide count as non-filler. Respects `total` when known:
 * returns null when every remaining episode is filler.
 */
export function nextNonFillerEpisode(
  kinds: string | null | undefined,
  current: number,
  total?: number | null
): number | null {
  const limit = total != null && total > 0 ? total : Infinity;
  for (let n = current + 1; n <= limit; n++) {
    if (!isFillerEpisode(kinds, n)) return n;
  }
  return null;
}

/**
 * Last episode before `current` that is not pure filler (mirror of nextNonFillerEpisode).
 * Returns null at episode 1 or when every earlier episode is filler.
 */
export function prevNonFillerEpisode(kinds: string | null | undefined, current: number): number | null {
  for (let n = Math.floor(current) - 1; n >= 1; n--) {
    if (!isFillerEpisode(kinds, n)) return n;
  }
  return null;
}

/**
 * Previous / next episode numbers around `current` for in-player navigation. `total` (when known)
 * caps Next; with `skipFillerKinds` (the "Skip filler episodes" pref on) both directions skip pure
 * filler, so Prev never lands on an episode Next would have skipped. null = no such neighbour.
 */
export function episodeNeighbors(
  current: number,
  total?: number | null,
  skipFillerKinds?: string | null
): { prev: number | null; next: number | null } {
  if (!Number.isInteger(current) || current < 1) return { prev: null, next: null };
  const atEnd = total != null && total > 0 && current >= total;
  return {
    prev: skipFillerKinds ? prevNonFillerEpisode(skipFillerKinds, current) : current > 1 ? current - 1 : null,
    next: atEnd ? null : skipFillerKinds ? nextNonFillerEpisode(skipFillerKinds, current, total) : current + 1,
  };
}

/** `episode` itself if it isn't filler, else the next non-filler after it. */
export function skipFillerFrom(
  kinds: string | null | undefined,
  episode: number,
  total?: number | null
): number | null {
  return isFillerEpisode(kinds, episode) ? nextNonFillerEpisode(kinds, episode, total) : episode;
}

export function countFiller(kinds: string | null | undefined, from = 1, to = Infinity): number {
  if (!kinds) return 0;
  let c = 0;
  const end = Math.min(to, kinds.length);
  for (let n = Math.max(1, from); n <= end; n++) if (kinds[n - 1] === 'f') c++;
  return c;
}

export function slugifyTitle(title: string): string {
  const base = typeof title.normalize === 'function' ? title.normalize('NFKD') : title;
  return base
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Candidate AFL slugs, most likely first. */
export function candidateSlugs(anime: FillerAnimeInput, anizip: AniZipMappingData | null): string[] {
  const raw: (string | null | undefined)[] = [];
  const ap = anizip?.mappings?.animeplanet_id;
  if (typeof ap === 'string') raw.push(ap);
  raw.push(anime.title?.english, anime.title?.romaji, ...(anime.synonyms ?? []));
  const t = anizip?.titles ?? {};
  // Latin-script titles ani.zip collects (e.g. "Detective Conan" for AniList's "Case Closed").
  raw.push(t.en, t['x-jat'], t.it, t.pt, t.es, t['es-419'], t.de, t.fr);
  const out: string[] = [];
  for (const r of raw) {
    if (typeof r !== 'string' || !r.trim()) continue;
    const s = slugifyTitle(r);
    if (s.length >= 3 && !out.includes(s)) out.push(s);
  }
  return out.slice(0, MAX_CANDIDATES);
}

const toDay = (d: string): number | null => {
  const t = Date.parse(`${d}T00:00:00Z`);
  return Number.isFinite(t) ? Math.round(t / DAY_MS) : null;
};

/**
 * Does this AFL table belong to this series? Compares air dates by episode number against
 * ani.zip (>= 80% within a week); without ani.zip dates, episode 1 vs AniList's start date.
 */
export function verifyRows(
  rows: FillerRow[],
  anime: FillerAnimeInput,
  anizip: AniZipMappingData | null
): boolean {
  if (rows.length === 0) return false;
  const az = anizip?.episodes ?? {};
  let compared = 0;
  let agree = 0;
  for (const r of rows) {
    if (!r.date) continue;
    const e = az[String(r.number)];
    const other = e?.airdate ?? e?.aired;
    if (typeof other !== 'string') continue;
    const a = toDay(r.date);
    const b = toDay(other.slice(0, 10));
    if (a == null || b == null) continue;
    compared++;
    if (Math.abs(a - b) <= 7) agree++;
  }
  const minCompared = Math.min(5, rows.length);
  if (compared >= minCompared) return agree / compared >= 0.8;

  const sd = anime.startDate;
  const first = rows.find((r) => r.number === 1)?.date;
  if (!first || !sd?.year) return false;
  const start = toDay(
    `${sd.year}-${String(sd.month ?? 1).padStart(2, '0')}-${String(sd.day ?? 1).padStart(2, '0')}`
  );
  const f = toDay(first);
  return start != null && f != null && Math.abs(start - f) <= 31;
}

/**
 * Only long TV series get a lookup: short shows essentially never have filler. An ongoing show
 * with no episode count qualifies only once it is past 26 episodes, or (no airing info) started
 * before last year, so ordinary seasonal shows cost no request.
 */
export function isFillerLookupWorthwhile(
  anime: FillerAnimeInput | null | undefined,
  nowYear: number = new Date().getFullYear()
): boolean {
  if (!anime?.id) return false;
  if (anime.format && anime.format !== 'TV') return false;
  if (anime.status === 'NOT_YET_RELEASED') return false;
  if (anime.episodes != null) return anime.episodes > 26;
  if (anime.status !== 'RELEASING' && anime.status !== 'HIATUS') return false;
  const next = anime.nextAiringEpisode?.episode;
  if (typeof next === 'number' && next > 0) return next > 27;
  const year = anime.startDate?.year;
  return typeof year === 'number' && year <= nowYear - 1;
}

// ---------------------------------------------------------------------------------------------
// Network + cache
// ---------------------------------------------------------------------------------------------

async function fetchShowPage(slug: string): Promise<string | null> {
  const res = await runSourceRequest({ source: 'animefillerlist', namespace: NS, host: 'www.animefillerlist.com' }, async () => {
    const r = await directRequestFull(`${AFL_BASE}${encodeURIComponent(slug)}`, {
      headers: { Accept: 'text/html,application/xhtml+xml' },
      timeoutMs: 20000,
      // Already inside runSourceRequest('animefillerlist') above.
      source: null,
    });
    // 404 = no such show: a real answer, not a source failure (don't trip the breaker).
    if (r.status !== 200 && r.status !== 404) {
      throw Object.assign(new Error(`HTTP ${r.status}`), { response: { status: r.status } });
    }
    return { headers: undefined, status: r.status, text: r.text };
  });
  return res.status === 200 ? res.text : null;
}

/**
 * "No guide" is only concluded from definitive answers (404, or a real table whose dates don't
 * match). A 200 without an episode table (challenge / error page, truncated body) throws, so
 * the cache keeps any previous guide and stores no 30-day negative entry.
 */
async function resolveGuide(anime: FillerAnimeInput, prevSlug: string | null): Promise<FillerGuide> {
  const anizip = anime.id ? await fetchAniZipMappings(anime.id).catch(() => null) : null;
  const slugs = prevSlug ? [prevSlug] : candidateSlugs(anime, anizip);
  let indeterminate = false;
  for (const slug of slugs) {
    const html = await fetchShowPage(slug);
    if (!html) continue;
    const rows = parseFillerListPage(html);
    if (rows.length === 0) {
      indeterminate = true;
      continue;
    }
    if (verifyRows(rows, anime, anizip)) return { slug, kinds: buildKinds(rows) };
  }
  if (indeterminate) throw new Error('animefillerlist: page without an episode table');
  return { slug: null, kinds: '' };
}

const memory = new Map<number, FillerGuide>();
const inflight = new Map<number, Promise<FillerGuide | null>>();

/** Synchronous read of an already-loaded guide (null = not loaded / none). */
export function peekFillerGuide(anilistId: number | null | undefined): FillerGuide | null {
  return anilistId ? memory.get(anilistId) ?? null : null;
}

export function resetFillerGuideMemoryForTests(): void {
  memory.clear();
  inflight.clear();
}

const isGuide = (d: unknown): d is FillerGuide =>
  !!d &&
  typeof d === 'object' &&
  typeof (d as FillerGuide).kinds === 'string' &&
  ((d as FillerGuide).slug === null || typeof (d as FillerGuide).slug === 'string');

/**
 * Filler guide for a series. Cached in FILLER_GUIDE (60 d finished / 7 d airing when found,
 * 30 d when the series has no AFL page). Never throws; null = unknown / not applicable.
 */
export async function getFillerGuide(anime: FillerAnimeInput | null | undefined): Promise<FillerGuide | null> {
  if (!anime || !isFillerLookupWorthwhile(anime)) return null;
  const id = anime.id as number;
  const mem = memory.get(id);
  if (mem) return mem;
  const running = inflight.get(id);
  if (running) return running;

  const airing = anime.status === 'RELEASING' || anime.status === 'HIATUS';
  const fetcher: QueryFetcher<FillerGuide> = async (prev) =>
    fetched(await resolveGuide(anime, prev?.data?.slug ?? null));

  const p = (async () => {
    try {
      const guide = await cachedQuery<FillerGuide>(NS, String(id), fetcher, null, {
        validate: isGuide,
        expiryFrom: (d, _c, nowMs) => ({
          softExpiresAt:
            nowMs + (d.slug == null ? MISSING_TTL_MS : airing ? FOUND_AIRING_TTL_MS : FOUND_FINISHED_TTL_MS),
        }),
      });
      if (guide && isGuide(guide)) {
        memory.set(id, guide);
        return guide;
      }
      return null;
    } catch {
      return null;
    } finally {
      inflight.delete(id);
    }
  })();
  inflight.set(id, p);
  return p;
}
