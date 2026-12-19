import { get, set } from '@/cache';
import { fetchWithSourceHealth } from '@/cache/fetchWithSourceHealth';
import {
  episodeNotYetDiscussable,
  isNegativeActive,
  lookupEpisodeTopic,
  nextNegativeRecord,
  type NegativeRecord,
} from '@/utils/forumCache/ttl';

const EPISODES_PER_PAGE = 100;
const REQUEST_TIMEOUT_MS = 6_000;
const MAL_WEB = 'https://myanimelist.net';
const JIKAN_BASE = 'https://api.jikan.moe/v4';
const MAP_NS = 'EPISODE_TOPIC_MAP';

/**
 * Parse MAL forum topic ID from a forum URL.
 * e.g. "https://myanimelist.net/forum/?topicid=123456" -> 123456
 */
export function parseTopicIdFromForumUrl(forumUrl: string): number | null {
  if (!forumUrl || typeof forumUrl !== 'string') return null;
  const match = forumUrl.match(/topicid=(\d+)/);
  return match ? parseInt(match[1], 10) : null;
}

/**
 * Parse MAL's `/anime/{id}/_/episode?offset=N` page into { episodeNumber: topicId }.
 * Each `<tr class="episode-list-data">` row has the episode number and a forum link.
 */
export function parseEpisodeTopicMap(html: string): Record<number, number> {
  const map: Record<number, number> = {};
  if (!html || typeof html !== 'string') return map;
  const rows = html.match(/<tr class="episode-list-data">[\s\S]*?<\/tr>/g) ?? [];
  for (const row of rows) {
    const num = row.match(/episode-number[^>]*>\s*(\d+)/);
    const topic = row.match(/topicid=(\d+)/);
    if (num && topic) map[parseInt(num[1], 10)] = parseInt(topic[1], 10);
  }
  return map;
}

/** Episode -> forum topic for one 100-episode page, straight from myanimelist.net (no Jikan). */
async function fetchTopicMapFromMal(
  malId: number,
  offset: number
): Promise<Record<number, number>> {
  const res = await fetchWithSourceHealth<string>(`${MAL_WEB}/anime/${malId}/_/episode`, {
    source: 'mal',
    namespace: MAP_NS,
    params: { offset },
    timeout: REQUEST_TIMEOUT_MS,
    responseType: 'text',
    headers: { Accept: 'text/html' },
  });
  return parseEpisodeTopicMap(typeof res.data === 'string' ? res.data : '');
}

/** Fallback: Jikan's episodes endpoint (each episode carries a forum_url). */
async function fetchTopicMapFromJikan(
  malId: number,
  page: number
): Promise<Record<number, number>> {
  const { data } = await fetchWithSourceHealth<{ data?: { mal_id: number; forum_url?: string }[] }>(
    `${JIKAN_BASE}/anime/${malId}/episodes`,
    { source: 'jikan', namespace: MAP_NS, params: { page }, timeout: REQUEST_TIMEOUT_MS }
  );
  const map: Record<number, number> = {};
  for (const ep of data?.data ?? []) {
    const id = ep.forum_url ? parseTopicIdFromForumUrl(ep.forum_url) : null;
    if (id != null) map[ep.mal_id] = id;
  }
  return map;
}

/** Concurrent lookups for the same page share one request. */
const inflight = new Map<string, Promise<Record<number, number> | null>>();

async function fetchMap(malId: number, offset: number, pageIndex: number): Promise<Record<number, number> | null> {
  try {
    return await fetchTopicMapFromMal(malId, offset);
  } catch {
    try {
      return await fetchTopicMapFromJikan(malId, pageIndex + 1);
    } catch {
      return null; // every source failed (or circuit open): not a "miss", do not negative-cache
    }
  }
}

/**
 * Get the MAL forum topic ID for a specific episode of an anime.
 * Source order: per-series cache -> myanimelist.net episode page -> Jikan.
 * Pages of 100 episodes are cached so switching episodes costs nothing. An episode missing
 * from a successfully fetched map is negative-cached (1 h, 6 h, 24 h backoff), and the fetch is
 * skipped entirely while the episode has not aired (plus a few hours for MAL to create the thread).
 *
 * @param airingAtSec optional unix-seconds airing time of this episode (e.g. AniList airingAt)
 * @returns topic id, or null if the episode has no discussion / every source failed
 */
export async function getEpisodeForumTopicId(
  malId: number,
  episodeNumber: number,
  airingAtSec?: number | null
): Promise<number | null> {
  if (!malId || episodeNumber < 1) return null;
  const nowMs = Date.now();
  const pageIndex = Math.floor((episodeNumber - 1) / EPISODES_PER_PAGE);
  const offset = pageIndex * EPISODES_PER_PAGE;
  const cacheKey = `ep_topics_${malId}_${offset}`;
  const negKey = `ep_neg_${malId}_${episodeNumber}`;

  const cached = (await get(MAP_NS, cacheKey).catch(() => null)) as Record<number, number> | null;
  const hit = lookupEpisodeTopic(cached, episodeNumber);
  if (hit != null) return hit;

  if (episodeNotYetDiscussable(airingAtSec, nowMs)) return null;
  const neg = (await get(MAP_NS, negKey).catch(() => null)) as NegativeRecord | null;
  if (isNegativeActive(neg, nowMs)) return null;

  let pending = inflight.get(cacheKey);
  if (!pending) {
    pending = fetchMap(malId, offset, pageIndex).finally(() => inflight.delete(cacheKey));
    inflight.set(cacheKey, pending);
  }
  const map = await pending;
  if (map == null) return null;

  const merged = { ...(cached && typeof cached === 'object' ? cached : {}), ...map };
  // Only cache non-empty maps: an empty one is far more likely a failed scrape than "no topics".
  if (Object.keys(merged).length > 0) set(MAP_NS, cacheKey, merged).catch(() => {});
  const found = lookupEpisodeTopic(merged, episodeNumber);
  if (found == null) {
    set(MAP_NS, negKey, nextNegativeRecord(neg, nowMs)).catch(() => {});
  }
  return found;
}
