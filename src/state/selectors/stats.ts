/**
 * Watch stats: pure functions over persisted state (watch history, episode durations, cached
 * anime details, Discover taste events, watchlist). No store / React imports so they are easy
 * to test and can't create import cycles.
 *
 * Dated stats (weekly activity, streaks, year recap) only use episodes that have a
 * `watchHistory.watchedAt` timestamp; totals and hours use every watched episode.
 */
import type { WatchlistItem, WatchlistStatus } from '@/state/watchlistSlice';
import type { TitleSource } from '@/utils/displayTitle';

/** Used when neither the player nor the anime details know an episode's length. */
export const DEFAULT_EPISODE_MINUTES = 24;
export const DEFAULT_WEEKS = 12;
export const TOP_LIMIT = 5;

const DAY_MS = 86_400_000;

/** Structural subset of cached Jikan anime details. */
export interface StatsAnimeDetails extends TitleSource {
  duration?: string | null;
  genres?: { name?: string | null }[] | null;
  studios?: { name?: string | null }[] | null;
}

export interface StatsInput {
  byAnime: Record<string, number[]>;
  watchedAt?: Record<string, number>;
  /** "malId-episodeNumber" -> seconds, from the player. */
  durationByKey?: Record<string, number>;
  animeDetails?: Record<string, StatsAnimeDetails | undefined>;
  /** Discover taste events: genre fallback when anime details aren't cached. */
  tasteEvents?: Record<string, { g?: string[] } | undefined>;
  watchlist?: WatchlistItem[];
  /** Extra title sources (e.g. Continue Watching entries) by malId. */
  titleSources?: Record<string, TitleSource | undefined>;
  now: number;
  weeks?: number;
}

export interface WeekBucket {
  /** Local midnight of the Monday that starts the week (ms). */
  weekStart: number;
  count: number;
}

export interface LabelCount {
  name: string;
  count: number;
}

export interface ShowCount {
  malId: number;
  episodes: number;
  source: TitleSource | null;
}

export interface YearRecap {
  year: number;
  episodes: number;
  hours: number;
  shows: number;
  activeDays: number;
  longestStreak: number;
  topShows: ShowCount[];
  topGenres: LabelCount[];
}

export type WatchlistStatusCounts = Record<WatchlistStatus, number>;

export interface WatchStats {
  totalEpisodes: number;
  totalShows: number;
  hours: number;
  /** Episodes with a watch date (the rest were marked before dates were tracked, or by hand). */
  datedEpisodes: number;
  weekly: WeekBucket[];
  currentStreak: number;
  longestStreak: number;
  topGenres: LabelCount[];
  topStudios: LabelCount[];
  watchlist: WatchlistStatusCounts;
  watchlistTotal: number;
  recap: YearRecap;
}

// ---------- dates ----------

/** Local calendar day as a whole-day index (DST safe). */
export function localDayIndex(ts: number): number {
  const d = new Date(ts);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
}

/** Local midnight of the Monday on or before `ts`. */
export function startOfWeek(ts: number): number {
  const d = new Date(ts);
  const back = (d.getDay() + 6) % 7; // Mon=0 .. Sun=6
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
}

/** Episode counts per week for the last `weeks` weeks (oldest first, current week last). */
export function weeklyBuckets(timestamps: number[], now: number, weeks = DEFAULT_WEEKS): WeekBucket[] {
  const cur = new Date(startOfWeek(now));
  const buckets: WeekBucket[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const start = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() - i * 7).getTime();
    buckets.push({ weekStart: start, count: 0 });
  }
  if (!buckets.length) return buckets;
  const index = new Map(buckets.map((b, i) => [b.weekStart, i]));
  const first = buckets[0].weekStart;
  for (const ts of timestamps) {
    if (!(ts >= first) || ts > now) continue;
    const i = index.get(startOfWeek(ts));
    if (i != null) buckets[i].count++;
  }
  return buckets;
}

/**
 * Daily watch streaks in local days. The current streak is still alive when the last watch was
 * today or yesterday (today isn't over yet).
 */
export function computeStreaks(timestamps: number[], now: number): { current: number; longest: number } {
  const days = [...new Set(timestamps.filter((t) => t > 0 && t <= now).map(localDayIndex))].sort((a, b) => a - b);
  if (!days.length) return { current: 0, longest: 0 };
  let longest = 1;
  let run = 1;
  for (let i = 1; i < days.length; i++) {
    run = days[i] === days[i - 1] + 1 ? run + 1 : 1;
    if (run > longest) longest = run;
  }
  const today = localDayIndex(now);
  const last = days[days.length - 1];
  return { current: today - last <= 1 ? run : 0, longest };
}

// ---------- hours ----------

/** Minutes from a Jikan duration string ("24 min per ep", "1 hr 5 min", "45 sec"); null if unknown. */
export function parseDurationMinutes(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const hr = /(\d+(?:\.\d+)?)\s*hr/i.exec(raw);
  const min = /(\d+(?:\.\d+)?)\s*min/i.exec(raw);
  const sec = /(\d+(?:\.\d+)?)\s*sec/i.exec(raw);
  const total = (hr ? Number(hr[1]) * 60 : 0) + (min ? Number(min[1]) : 0) + (sec ? Number(sec[1]) / 60 : 0);
  return total > 0 ? total : null;
}

/** Best known length of one episode in minutes: player duration, then anime details, then 24 min. */
export function episodeMinutes(
  malId: string | number,
  episodeNumber: number,
  durationByKey: Record<string, number> | undefined,
  details: StatsAnimeDetails | undefined
): number {
  const sec = durationByKey?.[`${malId}-${episodeNumber}`];
  if (typeof sec === 'number' && sec > 0 && Number.isFinite(sec)) return sec / 60;
  return parseDurationMinutes(details?.duration) ?? DEFAULT_EPISODE_MINUTES;
}

/** Estimated hours for a set of [malId, episodeNumber] pairs. */
export function estimateHours(
  episodes: [string, number][],
  durationByKey: Record<string, number> | undefined,
  animeDetails: Record<string, StatsAnimeDetails | undefined> | undefined
): number {
  let minutes = 0;
  for (const [id, ep] of episodes) minutes += episodeMinutes(id, ep, durationByKey, animeDetails?.[id]);
  return minutes / 60;
}

// ---------- counts ----------

/** Top `limit` labels by count (ties: alphabetical). */
export function topCounts(counts: Map<string, number>, limit = TOP_LIMIT): LabelCount[] {
  return [...counts.entries()]
    .filter(([name, count]) => name && count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

function names(list: { name?: string | null }[] | null | undefined): string[] {
  return (list ?? []).map((x) => (x?.name ?? '').trim()).filter(Boolean);
}

/** Genres for a show: cached details first, else what Discover recorded. */
function genresFor(id: string, input: Pick<StatsInput, 'animeDetails' | 'tasteEvents'>): string[] {
  const fromDetails = names(input.animeDetails?.[id]?.genres);
  if (fromDetails.length) return fromDetails;
  return (input.tasteEvents?.[id]?.g ?? []).filter((g) => typeof g === 'string' && g);
}

/** Genre / studio totals weighted by episodes watched per show. */
export function labelCounts(
  perShow: Map<string, number>,
  pick: (id: string) => string[],
  limit = TOP_LIMIT
): LabelCount[] {
  const counts = new Map<string, number>();
  for (const [id, eps] of perShow) {
    for (const name of new Set(pick(id))) counts.set(name, (counts.get(name) ?? 0) + eps);
  }
  return topCounts(counts, limit);
}

export function watchlistStatusCounts(items: WatchlistItem[] | undefined): WatchlistStatusCounts {
  const out: WatchlistStatusCounts = { watching: 0, plan: 0, on_hold: 0, completed: 0, dropped: 0 };
  for (const i of items ?? []) {
    if (i.hidden) continue;
    const s = i.status ?? 'plan';
    if (s in out) out[s]++;
  }
  return out;
}

// ---------- all together ----------

function titleSource(id: string, input: StatsInput, wl: Map<string, WatchlistItem>): TitleSource | null {
  return wl.get(id) ?? input.titleSources?.[id] ?? input.animeDetails?.[id] ?? null;
}

function topShows(perShow: Map<string, number>, input: StatsInput, wl: Map<string, WatchlistItem>): ShowCount[] {
  return [...perShow.entries()]
    .sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))
    .slice(0, TOP_LIMIT)
    .map(([id, episodes]) => ({ malId: Number(id), episodes, source: titleSource(id, input, wl) }));
}

export function computeWatchStats(input: StatsInput): WatchStats {
  const { now, durationByKey, animeDetails } = input;
  const watchedAt = input.watchedAt ?? {};
  const wl = new Map((input.watchlist ?? []).map((i) => [String(i.malId), i]));
  // Private (hidden) watchlist titles stay out of stats, like the other history views.
  const hidden = new Set((input.watchlist ?? []).filter((i) => i.hidden).map((i) => String(i.malId)));

  const all: [string, number][] = [];
  const dated: { id: string; ep: number; at: number }[] = [];
  const perShow = new Map<string, number>();
  for (const [id, eps] of Object.entries(input.byAnime ?? {})) {
    if (hidden.has(id) || !Array.isArray(eps)) continue;
    const unique = [...new Set(eps.filter((e) => typeof e === 'number' && Number.isFinite(e)))];
    if (!unique.length) continue;
    perShow.set(id, unique.length);
    for (const ep of unique) {
      all.push([id, ep]);
      const at = watchedAt[`${id}-${ep}`];
      if (typeof at === 'number' && at > 0 && at <= now) dated.push({ id, ep, at });
    }
  }

  const stamps = dated.map((d) => d.at);
  const streaks = computeStreaks(stamps, now);

  const year = new Date(now).getFullYear();
  const yearStart = new Date(year, 0, 1).getTime();
  const yearEnd = new Date(year + 1, 0, 1).getTime();
  const inYear = dated.filter((d) => d.at >= yearStart && d.at < yearEnd);
  const yearPerShow = new Map<string, number>();
  for (const d of inYear) yearPerShow.set(d.id, (yearPerShow.get(d.id) ?? 0) + 1);
  const yearStamps = inYear.map((d) => d.at);

  const wlCounts = watchlistStatusCounts(input.watchlist);

  return {
    totalEpisodes: all.length,
    totalShows: perShow.size,
    hours: estimateHours(all, durationByKey, animeDetails),
    datedEpisodes: dated.length,
    weekly: weeklyBuckets(stamps, now, input.weeks ?? DEFAULT_WEEKS),
    currentStreak: streaks.current,
    longestStreak: streaks.longest,
    topGenres: labelCounts(perShow, (id) => genresFor(id, input)),
    topStudios: labelCounts(perShow, (id) => names(animeDetails?.[id]?.studios)),
    watchlist: wlCounts,
    watchlistTotal: Object.values(wlCounts).reduce((a, b) => a + b, 0),
    recap: {
      year,
      episodes: inYear.length,
      hours: estimateHours(
        inYear.map((d) => [d.id, d.ep]),
        durationByKey,
        animeDetails
      ),
      shows: yearPerShow.size,
      activeDays: new Set(yearStamps.map(localDayIndex)).size,
      longestStreak: computeStreaks(yearStamps, now).longest,
      topShows: topShows(yearPerShow, input, wl),
      topGenres: labelCounts(yearPerShow, (id) => genresFor(id, input), 3),
    },
  };
}

// ---------- formatting ----------

/** "0", "0.4", "12", "1,234" */
export function formatHours(hours: number): string {
  if (!(hours > 0)) return '0';
  if (hours < 10) return String(Math.round(hours * 10) / 10);
  return Math.round(hours).toLocaleString('en-US');
}

/** Plain-text year recap for the Share sheet. `title` resolves a show's display title. */
export function buildRecapShareText(recap: YearRecap, title: (show: ShowCount) => string): string {
  const lines = [`My ${recap.year} anime recap on FeatherNeko`];
  lines.push(
    `${recap.episodes} episode${recap.episodes === 1 ? '' : 's'} across ${recap.shows} show${recap.shows === 1 ? '' : 's'}, about ${formatHours(recap.hours)} hours`
  );
  if (recap.longestStreak > 1) lines.push(`Longest streak: ${recap.longestStreak} days in a row`);
  if (recap.topShows.length) {
    lines.push('', 'Top shows:');
    recap.topShows.forEach((s, i) => {
      lines.push(`${i + 1}. ${title(s) || `#${s.malId}`} (${s.episodes} ep${s.episodes === 1 ? '' : 's'})`);
    });
  }
  if (recap.topGenres.length) {
    lines.push('', `Top genres: ${recap.topGenres.map((g) => g.name).join(', ')}`);
  }
  return lines.join('\n');
}
