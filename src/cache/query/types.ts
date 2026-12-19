/**
 * Fetcher contract for cachedQuery / useCachedQuery (agreed with the network layer).
 *
 * A fetcher returns either plain data, `fetched(data, validator)` or `notModified(validator)`.
 * Wrapped results are branded so a plain payload that happens to have a `data` or
 * `notModified` field is never mistaken for a wrapper.
 */

import type { CacheContext, CacheEntryMeta, CacheStatus, ExpiryFrom, Validator } from '../types';

export type { Validator };

const FETCH_RESULT_BRAND: unique symbol = Symbol.for('featherneko.cache.fetchResult');

export interface FetchedResult<T> {
  readonly [FETCH_RESULT_BRAND]: 'fetched';
  data: T;
  validator?: Validator;
}

export interface NotModifiedResult {
  readonly [FETCH_RESULT_BRAND]: 'notModified';
  notModified: true;
  validator?: Validator;
}

export type FetchResult<T> = T | FetchedResult<T> | NotModifiedResult;

/** Previous cached value handed to the fetcher (for conditional requests). */
export interface PreviousValue<T> {
  data: T;
  validator?: Validator;
}

export type QueryFetcher<T> = (prev?: PreviousValue<T>) => Promise<FetchResult<T>>;

/** Wrap a fetched payload with its HTTP validator (ETag / Last-Modified). */
export function fetched<T>(data: T, validator?: Validator): FetchedResult<T> {
  return { [FETCH_RESULT_BRAND]: 'fetched', data, validator } as FetchedResult<T>;
}

/** Signal a 304: keep cached data, refresh its soft TTL. */
export function notModified(validator?: Validator): NotModifiedResult {
  return { [FETCH_RESULT_BRAND]: 'notModified', notModified: true, validator } as NotModifiedResult;
}

export function isFetchedResult<T>(v: unknown): v is FetchedResult<T> {
  return typeof v === 'object' && v !== null && (v as any)[FETCH_RESULT_BRAND] === 'fetched';
}

export function isNotModifiedResult(v: unknown): v is NotModifiedResult {
  return typeof v === 'object' && v !== null && (v as any)[FETCH_RESULT_BRAND] === 'notModified';
}

export interface CachedQueryOptions<T> {
  /** Ignore freshness and fetch (still coalesced). */
  force?: boolean;
  /** Data-driven expiry for this call (wins over policy.expiryFrom). */
  expiryFrom?: ExpiryFrom<T>;
  /** Extra meta overrides applied on write. */
  overrides?: Partial<CacheEntryMeta>;
  /** Reject payloads that must not be cached (empty / error shapes). Rejected data is returned but not stored. */
  validate?: (data: T) => boolean;
  /** Override policy.changeRateBackoff. */
  changeRateBackoff?: boolean;
  /** Serve stale data when the fetch fails. Defaults to policy.allowStaleOnError (true if unset). */
  allowStaleOnError?: boolean;
}

export type QuerySource = 'cache' | 'network' | 'stale-fallback';

export interface CachedQueryResult<T> {
  /** null only when a negative entry short-circuited the query. */
  data: T | null;
  status: CacheStatus | 'miss';
  meta?: CacheEntryMeta;
  source: QuerySource;
  /** A background revalidation was started. */
  revalidating: boolean;
  error?: unknown;
}

export type { CacheContext };
