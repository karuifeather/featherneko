/**
 * Public API of the cache query layer.
 */

export {
  cachedQuery,
  cachedQueryResult,
  getCachedFresh,
  getCachedAny,
  peekCached,
  markStale,
  refreshCachedQuery,
} from './cachedQuery';
export type { CachedQueryResultWithRevalidation } from './cachedQuery';
export { useCachedQuery } from './useCachedQuery';
export type { UseCachedQueryResult, UseCachedQueryOptions, QueryHookStatus } from './useCachedQuery';
export { subscribe, notify, hasSubscribers } from './subscribe';
export type { CacheListener } from './subscribe';
export { tryAcquireForcedRefetch, FORCED_REFETCH_WINDOW_MS } from './refetchGuard';
export {
  fetched,
  notModified,
  isFetchedResult,
  isNotModifiedResult,
} from './types';
export type {
  Validator,
  FetchResult,
  FetchedResult,
  NotModifiedResult,
  PreviousValue,
  QueryFetcher,
  CachedQueryOptions,
  CachedQueryResult,
  QuerySource,
} from './types';
