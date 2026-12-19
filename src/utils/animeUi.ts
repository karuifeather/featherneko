/**
 * Pure UI helpers shared by home / details / search / watchlist.
 * Kept free of React / RN imports so they are trivially unit-testable.
 */

export const NOMINAL_EPISODE_SEC = 24 * 60;
const WEEK_SEC = 7 * 24 * 3600;

/** "17m left", "1h 5m left", "<1m left". Returns '' for non-positive / invalid input. */
export function formatRemaining(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return '<1m left';
  const totalMin = Math.round(seconds / 60);
  if (totalMin < 60) return `${totalMin}m left`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m === 0 ? `${h}h left` : `${h}h ${m}m left`;
}

/**
 * Best known episode length in seconds: the real duration recorded during playback wins over the
 * catalogue's nominal Kitsu length (minutes), so the list, the Watch button and the player agree.
 */
export function episodeLengthSeconds(
  kitsuLengthMin: number | null | undefined,
  knownDurationSec: number | null | undefined
): number | null {
  if (knownDurationSec != null && Number.isFinite(knownDurationSec) && knownDurationSec > 0) return knownDurationSec;
  if (kitsuLengthMin != null && Number.isFinite(kitsuLengthMin) && kitsuLengthMin > 0) return kitsuLengthMin * 60;
  return null;
}

/** Kitsu episode length (minutes) -> "24m". */
export function formatEpisodeLength(minutes: number | null | undefined): string | null {
  if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) return null;
  return `${Math.round(minutes)}m`;
}

export interface ResumeLike {
  /** Episode to play. When isCompleted, this is already the NEXT episode (see computeResumeInfo). */
  episodeNumber: number;
  seconds?: number;
  remainingSeconds?: number;
  isCompleted?: boolean;
}

export interface WatchCta {
  label: string;
  episodeNumber: number;
  resumeSeconds: number;
  kind: 'start' | 'resume' | 'next' | 'rewatch';
}

/**
 * Decide what the primary Watch button says and where it goes. `skipEpisode` (e.g. filler with
 * "Skip filler episodes" on) makes "Watch next" jump past those episodes.
 */
export function buildWatchCta(
  resume: ResumeLike | null | undefined,
  totalEpisodes?: number | null,
  skipEpisode?: (episode: number) => boolean
): WatchCta {
  if (!resume || !(resume.episodeNumber >= 1)) {
    return { label: 'Start Ep 1', episodeNumber: 1, resumeSeconds: 0, kind: 'start' };
  }
  if (resume.isCompleted) {
    // episodeNumber is already the next episode; only skipped episodes move it further.
    let next = resume.episodeNumber;
    const limit = totalEpisodes != null && totalEpisodes > 0 ? totalEpisodes : Infinity;
    // Bounded by the guide in practice: the predicate is false past its last known episode.
    while (skipEpisode && next <= limit && skipEpisode(next)) next++;
    if (totalEpisodes != null && totalEpisodes > 0 && next > totalEpisodes) {
      return { label: 'Watch again from Ep 1', episodeNumber: 1, resumeSeconds: 0, kind: 'rewatch' };
    }
    return { label: `Watch next: Ep ${next}`, episodeNumber: next, resumeSeconds: 0, kind: 'next' };
  }
  const left = formatRemaining(resume.remainingSeconds);
  return {
    label: `Resume Ep ${resume.episodeNumber}${left ? ` · ${left}` : ''}`,
    episodeNumber: resume.episodeNumber,
    resumeSeconds: Math.max(0, Math.floor(resume.seconds ?? 0)),
    kind: 'resume',
  };
}

export type EpisodeFilter = 'all' | 'unwatched';

export function filterEpisodesByWatched<T extends { attributes?: { number?: number } }>(
  episodes: T[],
  filter: EpisodeFilter,
  watched: Set<number>
): T[] {
  if (filter === 'all') return episodes;
  return episodes.filter((e) => !watched.has(e.attributes?.number ?? -1));
}

/** First episode number the user hasn't watched (1 if none watched), ignoring skipped ones. */
export function firstUnwatchedEpisode(
  watched: Set<number>,
  total: number,
  skipEpisode?: (episode: number) => boolean
): number | null {
  for (let i = 1; i <= total; i++) if (!watched.has(i) && !skipEpisode?.(i)) return i;
  return null;
}

export const MAX_RECENT_SEARCHES = 10;

/** Prepend a query, dedupe case-insensitively, trim, cap length. */
export function pushRecentSearch(
  list: string[],
  query: string,
  max: number = MAX_RECENT_SEARCHES
): string[] {
  const q = query.trim().replace(/\s+/g, ' ');
  if (!q) return list;
  const lower = q.toLowerCase();
  return [q, ...list.filter((s) => s.toLowerCase() !== lower)].slice(0, max);
}

/** Airing within the past week (best-effort, from AniList nextAiringEpisode). */
export function isNewEpisode(
  status: string | null | undefined,
  next: { airingAt?: number | null; episode?: number | null } | null | undefined,
  nowSec: number = Math.floor(Date.now() / 1000)
): boolean {
  if (status !== 'RELEASING' || !next || next.airingAt == null) return false;
  if (next.episode != null && next.episode <= 1) return false;
  const until = next.airingAt - nowSec;
  return until > 0 && until <= WEEK_SEC;
}

export type WatchlistStatus = 'watching' | 'plan' | 'on_hold' | 'completed' | 'dropped';
export const WATCHLIST_STATUSES: { key: WatchlistStatus; label: string }[] = [
  { key: 'watching', label: 'Watching' },
  { key: 'plan', label: 'Plan to watch' },
  { key: 'on_hold', label: 'On hold' },
  { key: 'completed', label: 'Completed' },
  { key: 'dropped', label: 'Dropped' },
];

export type WatchlistSort = 'added' | 'title' | 'lastWatched';

interface SortableItem {
  malId: number;
  title: string;
  addedAt?: number;
  status?: WatchlistStatus;
}

export function filterWatchlistByStatus<T extends SortableItem>(
  items: T[],
  status: WatchlistStatus | 'all'
): T[] {
  if (status === 'all') return items;
  return items.filter((i) => (i.status ?? 'plan') === status);
}

export function sortWatchlist<T extends SortableItem>(
  items: T[],
  sort: WatchlistSort,
  lastWatchedAt: Record<number, number> = {},
  getTitle: (i: T) => string = (i) => i.title
): T[] {
  const copy = [...items];
  if (sort === 'title') {
    copy.sort((a, b) => getTitle(a).localeCompare(getTitle(b)));
  } else if (sort === 'lastWatched') {
    copy.sort(
      (a, b) =>
        (lastWatchedAt[b.malId] ?? 0) - (lastWatchedAt[a.malId] ?? 0) ||
        (b.addedAt ?? 0) - (a.addedAt ?? 0)
    );
  } else {
    copy.sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));
  }
  return copy;
}

/** Strip html + collapse whitespace. */
export function plainText(s: string | null | undefined): string {
  return (s ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function formatLabel(format: string | null | undefined): string | null {
  if (!format) return null;
  const map: Record<string, string> = { TV: 'TV', TV_SHORT: 'TV Short', MOVIE: 'Movie', OVA: 'OVA', ONA: 'ONA', SPECIAL: 'Special', MUSIC: 'Music' };
  return map[format] ?? format;
}

export interface SearchFilters {
  year?: number | null;
  season?: string | null;
  format?: string | null;
  status?: string | null;
  genre?: string | null;
}

export function countActiveFilters(f: SearchFilters): number {
  return (['year', 'season', 'format', 'status', 'genre'] as const).filter((k) => f[k] != null && f[k] !== '').length;
}

/** AniList variables: only defined keys, sort by relevance when searching else popularity. */
export function buildSearchVariables(
  search: string,
  f: SearchFilters,
  perPage = 25
): Record<string, unknown> {
  const q = search.trim();
  const v: Record<string, unknown> = {
    perPage,
    sort: q ? ['SEARCH_MATCH'] : ['POPULARITY_DESC'],
  };
  if (q) v.search = q;
  if (f.year) v.seasonYear = f.year;
  if (f.season) v.season = f.season;
  if (f.format) v.format = f.format;
  if (f.status) v.status = f.status;
  if (f.genre) v.genre = f.genre;
  return v;
}

/** Drop corrupted/partial persisted Continue Watching entries. */
export function sanitizeContinueEntries<
  T extends { malId: number; title: string; episodeNumber: number; coverImage?: string | null },
>(raw: unknown): T[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (e): e is T =>
      !!e &&
      typeof e.malId === 'number' &&
      Number.isFinite(e.malId) &&
      e.malId > 0 &&
      !!e.title &&
      typeof e.episodeNumber === 'number' &&
      (e.coverImage == null || typeof e.coverImage === 'string')
  );
}

/** Derived display state for one Continue Watching card. */
export function computeContinueCard(
  entry: { episodeNumber: number; progressSeconds?: number },
  info: { seconds?: number; duration?: number },
  completedThreshold: number
): { fraction: number; finished: boolean; targetEp: number; resumeAt: number; subtitle: string } {
  const seconds = info.seconds || entry.progressSeconds || 0;
  const duration = info.duration || NOMINAL_EPISODE_SEC;
  const fraction = Math.min(1, seconds / duration);
  const finished = fraction >= completedThreshold;
  const targetEp = finished ? entry.episodeNumber + 1 : entry.episodeNumber;
  const resumeAt = finished ? 0 : Math.floor(seconds);
  const left = finished ? '' : formatRemaining(duration - seconds);
  const subtitle = finished
    ? `Up next · Ep ${targetEp}`
    : `Ep ${targetEp}${left ? ` · ${left}` : ''}`;
  return { fraction, finished, targetEp, resumeAt, subtitle };
}

/** AniList 0-100 score -> "8.5" (1-decimal, 10-point). Returns null when absent/zero. */
export function formatScore10(score: number | null | undefined): string | null {
  if (score == null || !Number.isFinite(score) || score <= 0) return null;
  return (score / 10).toFixed(1);
}
