/**
 * Pure TTL / backoff logic for forum caching (docs/cache-efficiency-plan.md sections 4, 7, 9).
 */

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

export const LAST_PAGE_MIN_SOFT_MS = 6 * HOUR;
export const LAST_PAGE_MAX_SOFT_MS = 7 * 24 * HOUR;
/** Episode threads are busy for about this long after the episode airs. */
export const EPISODE_BUSY_WINDOW_MS = 48 * HOUR;
/** While an episode thread is busy, never go longer than this between checks. */
export const EPISODE_BUSY_MAX_SOFT_MS = 6 * HOUR;
/** MAL creates the episode thread a little after airing. */
export const TOPIC_CREATION_GRACE_MS = 3 * HOUR;

export const FORUM_LIST_MIN_SOFT_MS = 7 * 24 * HOUR;
export const FORUM_LIST_MAX_SOFT_MS = 14 * 24 * HOUR;

/** Newest `created_at` (epoch ms) across posts, or null. */
export function newestPostTime(posts: ReadonlyArray<{ created_at?: string }> | null | undefined): number | null {
  if (!Array.isArray(posts)) return null;
  let max: number | null = null;
  for (const p of posts) {
    const t = p?.created_at ? Date.parse(p.created_at) : NaN;
    if (Number.isFinite(t) && (max == null || t > max)) max = t;
  }
  return max;
}

/**
 * Soft TTL of a topic's LAST page: clamp(age of newest post / 10, 6 h, 7 d).
 * `airedAtMs` (episode threads): within 48 h of airing the thread is busy, so cap at 6 h.
 * Pull-to-refresh still forces a fetch (at most once per 60 s per key).
 */
export function lastPageSoftTtlMs(
  newestPostAtMs: number | null | undefined,
  nowMs: number,
  airedAtMs?: number | null
): number {
  let ttl: number;
  if (newestPostAtMs == null || !Number.isFinite(newestPostAtMs)) {
    ttl = LAST_PAGE_MIN_SOFT_MS;
  } else {
    const age = Math.max(0, nowMs - newestPostAtMs);
    ttl = Math.min(Math.max(age / 10, LAST_PAGE_MIN_SOFT_MS), LAST_PAGE_MAX_SOFT_MS);
  }
  if (airedAtMs != null && Number.isFinite(airedAtMs)) {
    const sinceAir = nowMs - airedAtMs;
    if (sinceAir >= 0 && sinceAir < EPISODE_BUSY_WINDOW_MS) {
      ttl = Math.min(ttl, EPISODE_BUSY_MAX_SOFT_MS);
    }
  }
  return ttl;
}

/** Soft expiry (absolute ms) for a last page, from its posts. */
export function lastPageSoftExpiresAt(
  posts: ReadonlyArray<{ created_at?: string }> | null | undefined,
  nowMs: number,
  airedAtMs?: number | null
): number {
  return nowMs + lastPageSoftTtlMs(newestPostTime(posts), nowMs, airedAtMs);
}

/**
 * Soft expiry (absolute ms) for a Jikan forum list: at least 7 d and never before the response
 * `Expires` hint (Jikan serves 24 h server-side caches), capped at 14 d.
 */
export function jikanListSoftExpiresAt(nowMs: number, expiresAtMs?: number | null): number {
  const floor = nowMs + FORUM_LIST_MIN_SOFT_MS;
  const hinted = expiresAtMs != null && Number.isFinite(expiresAtMs) ? expiresAtMs : 0;
  return Math.min(Math.max(floor, hinted), nowMs + FORUM_LIST_MAX_SOFT_MS);
}

const NEGATIVE_BACKOFF_MS = [1 * HOUR, 6 * HOUR, 24 * HOUR];

/** Backoff after the Nth consecutive miss (1-based): 1 h, 6 h, 24 h, then 24 h. */
export function negativeBackoffMs(attempts: number): number {
  const i = Math.min(Math.max(Math.floor(attempts), 1), NEGATIVE_BACKOFF_MS.length) - 1;
  return NEGATIVE_BACKOFF_MS[i];
}

export interface NegativeRecord {
  attempts: number;
  retryAt: number;
}

export function nextNegativeRecord(prev: NegativeRecord | null | undefined, nowMs: number): NegativeRecord {
  const attempts = (prev?.attempts ?? 0) + 1;
  return { attempts, retryAt: nowMs + negativeBackoffMs(attempts) };
}

export function isNegativeActive(rec: NegativeRecord | null | undefined, nowMs: number): boolean {
  return !!rec && typeof rec.retryAt === 'number' && rec.retryAt > nowMs;
}

/** True when the episode has not aired yet (or MAL cannot have created its thread). airingAt is unix seconds. */
export function episodeNotYetDiscussable(airingAtSec: number | null | undefined, nowMs: number): boolean {
  if (airingAtSec == null || !Number.isFinite(airingAtSec) || airingAtSec <= 0) return false;
  return airingAtSec * 1000 + TOPIC_CREATION_GRACE_MS > nowMs;
}

/** Map lookup tolerant of string keys from JSON round trips. */
export function lookupEpisodeTopic(map: Record<number, number> | null | undefined, episode: number): number | null {
  if (!map || typeof map !== 'object') return null;
  const v = (map as Record<string | number, number>)[episode];
  return typeof v === 'number' ? v : null;
}
