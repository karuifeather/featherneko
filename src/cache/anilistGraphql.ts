/**
 * Single AniList GraphQL entry point for discovery screens: goes through the source-health
 * wrapper (timeouts, circuit breaker, per-source budget). Cache it with cachedQuery /
 * useCachedQuery; never call axios directly.
 */

import { postJsonWithSourceHealth } from './fetchWithSourceHealth';

export const ANILIST_ENDPOINT = 'https://graphql.anilist.co';

export async function anilistGraphql<T = any>(
  query: string,
  variables?: Record<string, unknown>,
  namespace?: string
): Promise<T> {
  const res = await postJsonWithSourceHealth<T>(
    ANILIST_ENDPOINT,
    variables ? { query, variables } : { query },
    { source: 'anilist', namespace }
  );
  return res.data;
}
