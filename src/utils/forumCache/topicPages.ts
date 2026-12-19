/**
 * Cached loading of MAL forum topic pages.
 *
 * - Non-last pages live in MAL_FORUM_TOPIC_PAGE (long TTL: a full page almost never changes).
 * - The last page (and any page not yet known to be non-last) lives in MAL_FORUM_TOPIC with a
 *   data-driven soft expiry from the newest post age (see ttl.ts).
 * - Everything goes through MalClient (central wrapper: timeout, circuit breaker, budget).
 */

import MalClient, { type ForumPost, type ForumTopicResponse } from '../malClient';
import { cachedQueryResult } from '@/cache/query/cachedQuery';
import { getCachedAny } from '@/cache/query/cachedQuery';
import { tryAcquireForcedRefetch } from '@/cache/query/refetchGuard';
import * as cacheService from '@/cache/cacheService';
import { lastPageSoftExpiresAt, newestPostTime } from './ttl';

export const TOPIC_LAST_NS = 'MAL_FORUM_TOPIC';
export const TOPIC_PAGE_NS = 'MAL_FORUM_TOPIC_PAGE';

export interface CachedTopicPage {
  response?: ForumTopicResponse;
  posts: ForumPost[];
  nextPage: string | null;
  total?: number;
}

export function topicPageKey(topicId: number, url?: string | null): string {
  if (!url) return `topic_${topicId}`;
  try {
    const offset = new URL(url).searchParams.get('offset') ?? '';
    return `topic_${topicId}_o${offset || 'next'}`;
  } catch {
    return `topic_${topicId}_next`;
  }
}

/** Normalize a MAL topic response (first page or `paging.next` page) into the cached shape. */
export function normalizeTopicResponse(response: unknown, isInitial: boolean): CachedTopicPage {
  const r = response as any;
  const body = r?.data ?? r;
  const posts = body?.data?.posts ?? body?.posts ?? [];
  const paging = body?.paging ?? r?.paging;
  const nextPage: string | null = paging?.next ?? null;
  const rawTotal = paging?.total ?? body?.total;
  const total = typeof rawTotal === 'number' ? rawTotal : undefined;
  let stored: ForumTopicResponse | undefined;
  if (isInitial && r) {
    // Posts are stored separately; keep only title/poll in the response.
    stored = { ...r, data: { ...(r.data ?? {}), posts: [] } } as ForumTopicResponse;
  }
  return { response: stored, posts: Array.isArray(posts) ? posts : [], nextPage, total };
}

export interface LoadTopicPageOptions {
  /** Episode airing time (unix seconds) for episode threads; shortens last-page TTL while busy. */
  airingAtSec?: number | null;
  /** Pull-to-refresh: bypass freshness (at most once per 60 s per key). */
  force?: boolean;
  /** Injected for tests. */
  client?: Pick<MalClient, 'getTopicDetails' | 'getByUrl'>;
}

export interface LoadedTopicPage {
  page: CachedTopicPage;
  key: string;
  namespace: string;
  /** A background revalidation is running; subscribers (see subscribeTopicPage) get the result. */
  revalidating: boolean;
}

export async function loadTopicPage(
  topicId: number,
  url: string | undefined,
  opts: LoadTopicPageOptions = {}
): Promise<LoadedTopicPage> {
  const key = topicPageKey(topicId, url);
  const isInitial = !url;
  const client = opts.client ?? new MalClient();
  const airedAtMs = opts.airingAtSec ? opts.airingAtSec * 1000 : null;

  const fetcher = async (): Promise<CachedTopicPage> => {
    const response = url ? await client.getByUrl(url) : await client.getTopicDetails(topicId, ['poll'], 25);
    const page = normalizeTopicResponse(response, isInitial);
    if (page.nextPage) {
      // Known non-last page: give it the long-lived namespace for the next visit.
      cacheService.set(TOPIC_PAGE_NS, key, page).catch(() => {});
    }
    return page;
  };

  const known = await getCachedAny<CachedTopicPage>(TOPIC_PAGE_NS, key);
  const nonLast = known.data != null && Array.isArray(known.data.posts) && known.data.nextPage != null;
  const namespace = nonLast ? TOPIC_PAGE_NS : TOPIC_LAST_NS;
  const force = opts.force === true && tryAcquireForcedRefetch(namespace, key);

  const r = await cachedQueryResult<CachedTopicPage>(namespace, key, fetcher, null, {
    force,
    validate: (d) => Array.isArray(d?.posts),
    expiryFrom:
      namespace === TOPIC_LAST_NS
        ? (d, _ctx, nowMs) =>
            d.nextPage ? null : { softExpiresAt: lastPageSoftExpiresAt(d.posts, nowMs, airedAtMs) }
        : undefined,
  });
  if (!r.data) throw new Error('empty topic page');
  if (namespace === TOPIC_LAST_NS && r.source === 'network' && r.data.nextPage) {
    // The fetcher already stored it as a non-last page (long-lived namespace); drop the
    // short-lived copy cachedQuery just committed so the page is not kept twice.
    cacheService.remove(TOPIC_LAST_NS, key).catch(() => {});
  }
  return { page: r.data, key, namespace, revalidating: r.revalidating };
}

/** Append only posts not already loaded (duplicate ids break FlatList keys). */
export function newPostsOnly(prev: ForumPost[], incoming: ForumPost[]): ForumPost[] {
  const seen = new Set(prev.map((p) => p.id));
  return incoming.filter((p) => !seen.has(p.id));
}

export { newestPostTime };
