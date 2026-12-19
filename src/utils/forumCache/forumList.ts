/**
 * Cached forum topic list. Primary source: MAL's anime-scoped forum page (exact, 50 per page,
 * see malForumScrape.ts). Fallback when MAL is unreachable: Jikan's list (page 1 only, ETag
 * revalidation).
 */

import type { JikanForum } from '@tutkli/jikan-ts';
import { cachedQueryResult } from '@/cache/query/cachedQuery';
import { fetched, type QueryFetcher } from '@/cache/query/types';
import { fetchConditional, isNotModifiedResult } from '@/cache/net/conditional';
import { jikanListSoftExpiresAt } from './ttl';
import { fetchForumPageFromMal, MAL_FORUM_PAGE_SIZE } from './malForumScrape';

export { fetchForumPageFromMal, parseForumListHtml } from './malForumScrape';

export type ForumFilter = 'all' | 'episode' | 'other';

export const JIKAN_LIST_NS = 'JIKAN_FORUM_LIST';
export const MAL_LIST_NS = 'MAL_FORUM_LIST';
const JIKAN_BASE = 'https://api.jikan.moe/v4';

export const forumListKey = (malId: number, filter: ForumFilter, page: number) =>
  `${malId}_${filter}_${page}`;
/** `v3_`: anime-scoped MAL scrape. v2 cached rows with a bogus "now" date; `list_*` were wrong-series title searches. */
export const malListKey = (malId: number, filter: ForumFilter, page: number) =>
  `v3_${malId}_${filter}_${page}`;

/** Update items already loaded (fresh counts/dates), append new ones. Keeps order and identity otherwise. */
export function mergeForumPage<T extends { mal_id: number }>(prev: T[], incoming: T[]): T[] {
  const byId = new Map(incoming.map((f) => [f.mal_id, f]));
  const seen = new Set<number>();
  let changed = false;
  const out = prev.map((f) => {
    seen.add(f.mal_id);
    const n = byId.get(f.mal_id);
    if (n && JSON.stringify(n) !== JSON.stringify(f)) {
      changed = true;
      return n;
    }
    return f;
  });
  for (const f of incoming) {
    if (!seen.has(f.mal_id)) {
      out.push(f);
      changed = true;
    }
  }
  return changed ? out : prev;
}

export interface LoadForumListOptions {
  /** Unused since the list is scoped by MAL anime id; kept so callers need no change. */
  titles?: string[];
}

export interface LoadedForumList {
  list: JikanForum[];
  key: string;
  namespace: string;
  revalidating: boolean;
  /** True when the list came from Jikan instead of MAL (only ever page 1). */
  fromFallback: boolean;
  /** A further page may exist. */
  hasMore: boolean;
}

/**
 * One page of the forum list. MAL's anime-scoped list is primary (exact + paginated); Jikan only
 * serves page 1 when MAL is unreachable. Throws only when both fail and nothing is cached.
 */
export async function loadForumListPage(
  malId: number,
  filter: ForumFilter,
  page: number,
  _opts: LoadForumListOptions = {}
): Promise<LoadedForumList> {
  const mkey = malListKey(malId, filter, page);
  try {
    const r = await cachedQueryResult<JikanForum[]>(
      MAL_LIST_NS,
      mkey,
      () => fetchForumPageFromMal(malId, filter, page),
      null,
      // Policy TTL (7 d soft) with change-rate backoff: an unchanged list stretches its TTL.
      { validate: Array.isArray }
    );
    const list = r.data ?? [];
    return {
      list,
      key: mkey,
      namespace: MAL_LIST_NS,
      revalidating: r.revalidating,
      fromFallback: false,
      hasMore: list.length >= MAL_FORUM_PAGE_SIZE,
    };
  } catch (malErr) {
    if (page > 1) throw malErr; // Jikan has no pagination
    const key = forumListKey(malId, filter, page);
    let expiresAt: number | undefined;
    const fetcher: QueryFetcher<JikanForum[]> = async (prev) => {
      const res = await fetchConditional<{ data?: JikanForum[] }>(
        `${JIKAN_BASE}/anime/${malId}/forum`,
        { source: 'jikan', namespace: JIKAN_LIST_NS, params: { filter } },
        prev
      );
      expiresAt = (res as { hints?: { expiresAt?: number } }).hints?.expiresAt;
      if (isNotModifiedResult(res)) return res;
      const list = Array.isArray(res.data?.data) ? res.data.data : [];
      return fetched(list, res.validator);
    };
    try {
      const r = await cachedQueryResult<JikanForum[]>(JIKAN_LIST_NS, key, fetcher, null, {
        validate: Array.isArray,
        expiryFrom: (_d, _c, nowMs) => ({ softExpiresAt: jikanListSoftExpiresAt(nowMs, expiresAt) }),
      });
      return {
        list: r.data ?? [],
        key,
        namespace: JIKAN_LIST_NS,
        revalidating: r.revalidating,
        fromFallback: true,
        hasMore: false,
      };
    } catch {
      throw malErr;
    }
  }
}
