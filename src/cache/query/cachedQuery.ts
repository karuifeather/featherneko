/**
 * cachedQuery: the single read path (plan section 2).
 *
 *   fresh / immutable  -> return cached, zero requests
 *   stale              -> return cached now, revalidate in background (skipped while the
 *                         source is rate limited / circuit open), subscribers get fresh data
 *   expired / miss     -> blocking fetch (coalesced per ns:key)
 *   fetch error        -> serve stale/expired copy if allowStaleOnError
 *   negative           -> null, no request
 *
 * Revalidation understands conditional results (notModified) and applies change-rate
 * backoff: identical content doubles the soft TTL (cap 8x) and skips the body write + notify.
 */

import type { CacheContext, CacheEntry, CacheEntryMeta, ResolvedCachePolicy, Validator } from '../types';
import * as cacheService from '../cacheService';
import { resolvePolicy, computeEntryExpiry, DEFAULT_MAX_TTL_MULTIPLIER } from '../policyEngine';
import { buildEntry, contentHashOf } from '../persistent/responseCache';
import { evaluateCacheStatus, isServableWithoutFetch } from '../utils/cacheStatus';
import { now } from '../utils/clock';
import { coalesce } from '../revalidation/requestCoalescer';
import { markRevalidating, unmarkRevalidating } from '../revalidation/revalidator';
import { runWithPriority } from '../net/priorityContext';
import { backgroundRevalidationBlock, isSourceUsable } from './sourceGate';
import { recordCacheMetric } from '../metrics';
import { cacheLog } from '../utils/logger';
import { tryAcquireForcedRefetch } from './refetchGuard';
import {
  isFetchedResult,
  isNotModifiedResult,
  type CachedQueryOptions,
  type CachedQueryResult,
  type FetchResult,
  type QueryFetcher,
} from './types';

interface Committed<T> {
  data: T;
  meta?: CacheEntryMeta;
  changed: boolean;
}

export interface CachedQueryResultWithRevalidation<T> extends CachedQueryResult<T> {
  /** Settles when a background revalidation started by this call finishes (never rejects). */
  revalidation?: Promise<void>;
}

function sameValidator(a?: Validator, b?: Validator): boolean {
  return (a?.etag ?? null) === (b?.etag ?? null) && (a?.lastModified ?? null) === (b?.lastModified ?? null);
}

function allowStale<T>(policy: ResolvedCachePolicy, opts?: CachedQueryOptions<T>): boolean {
  return opts?.allowStaleOnError ?? policy.allowStaleOnError ?? true;
}

async function commitFetchResult<T>(
  namespace: string,
  key: string,
  result: FetchResult<T>,
  context: CacheContext | null | undefined,
  opts: CachedQueryOptions<T> | undefined,
  prev: CacheEntry<T> | null
): Promise<Committed<T>> {
  const policy = resolvePolicy(namespace, context);
  const n = now();

  if (isNotModifiedResult(result)) {
    if (!prev || prev.data == null) {
      throw new Error(`[cache] notModified for ${namespace}:${key} without a cached value`);
    }
    recordCacheMetric('not_modified_ttl_refreshed', { namespace, source: policy.source });
    const exp = computeEntryExpiry(policy, context, prev.data, n, {
      expiryFrom: opts?.expiryFrom,
      ttlMultiplier: prev.meta.ttlMultiplier ?? 1,
    });
    const validator = result.validator ?? prev.meta.validator;
    const patch: Partial<CacheEntryMeta> = {
      ...exp,
      fetchedAt: n,
      unchangedCount: (prev.meta.unchangedCount ?? 0) + 1,
      validator,
    };
    if (!sameValidator(validator, prev.meta.validator)) {
      const entry: CacheEntry<T> = { meta: { ...prev.meta, ...patch, updatedAt: n }, data: prev.data };
      await cacheService.writeEntry(entry, true);
      return { data: prev.data, meta: entry.meta, changed: false };
    }
    const next = cacheService.updateEntryTiming(prev, patch);
    return { data: prev.data, meta: next.meta, changed: false };
  }

  let data: T;
  let validator: Validator | undefined;
  if (isFetchedResult<T>(result)) {
    data = result.data;
    validator = result.validator;
  } else {
    data = result as T;
  }

  if (opts?.validate && !opts.validate(data)) {
    recordCacheMetric('payload_rejected', { namespace });
    return { data, changed: true };
  }

  const hash = contentHashOf(data);
  const backoff = opts?.changeRateBackoff ?? policy.changeRateBackoff ?? false;

  if (prev && prev.data != null && hash != null && prev.meta.contentHash === hash) {
    const cap = policy.maxTtlMultiplier ?? DEFAULT_MAX_TTL_MULTIPLIER;
    const prevMult = prev.meta.ttlMultiplier ?? 1;
    const mult = backoff ? Math.min(prevMult * 2, cap) : prevMult;
    const exp = computeEntryExpiry(policy, context, data, n, {
      expiryFrom: opts?.expiryFrom,
      ttlMultiplier: mult,
    });
    const nextValidator = validator ?? prev.meta.validator;
    const patch: Partial<CacheEntryMeta> = {
      ...exp,
      fetchedAt: n,
      ttlMultiplier: mult,
      unchangedCount: (prev.meta.unchangedCount ?? 0) + 1,
      validator: nextValidator,
    };
    if (mult > prevMult) recordCacheMetric('ttl_backoff_extended', { namespace });
    if (!sameValidator(nextValidator, prev.meta.validator)) {
      const entry: CacheEntry<T> = { meta: { ...prev.meta, ...patch, updatedAt: n }, data: prev.data };
      await cacheService.writeEntry(entry, true);
      return { data: prev.data, meta: entry.meta, changed: false };
    }
    recordCacheMetric('content_unchanged_write_skipped', { namespace });
    const next = cacheService.updateEntryTiming(prev, patch);
    return { data: prev.data, meta: next.meta, changed: false };
  }

  if (prev && (prev.meta.ttlMultiplier ?? 1) > 1) recordCacheMetric('ttl_backoff_reset', { namespace });
  const entry = buildEntry<T>({
    namespace,
    key,
    data,
    context,
    overrides: { ...opts?.overrides, validator, contentHash: hash },
    options: { expiryFrom: opts?.expiryFrom, ttlMultiplier: 1 },
  });
  await cacheService.writeEntry(entry);
  return { data, meta: entry.meta, changed: true };
}

async function fetchAndCommit<T>(
  namespace: string,
  key: string,
  fetcher: QueryFetcher<T>,
  context: CacheContext | null | undefined,
  opts: CachedQueryOptions<T> | undefined,
  prev: CacheEntry<T> | null,
  recheckFresh: boolean,
  background = false
): Promise<Committed<T>> {
  if (recheckFresh) {
    // Another caller may have written while we waited to enter the coalescer.
    const p = cacheService.peek<T>(namespace, key);
    if (p && p.data != null && isServableWithoutFetch(p.status)) {
      recordCacheMetric('request_avoided_fresh', { namespace });
      return { data: p.data, meta: p.meta, changed: false };
    }
  }
  const policy = resolvePolicy(namespace, context);
  recordCacheMetric('network_fetch_started', { namespace, source: policy.source });
  const t0 = now();
  let result: FetchResult<T>;
  try {
    const arg = prev && prev.data != null ? { data: prev.data, validator: prev.meta.validator } : undefined;
    result = await (background ? runWithPriority('background', () => fetcher(arg)) : fetcher(arg));
  } catch (e) {
    recordCacheMetric('network_fetch_failure', { namespace, source: policy.source });
    throw e;
  }
  recordCacheMetric('network_fetch_success', {
    namespace,
    source: policy.source,
    durationMs: now() - t0,
  });
  return commitFetchResult(namespace, key, result, context, opts, prev);
}

function startBackgroundRevalidation<T>(
  namespace: string,
  key: string,
  fetcher: QueryFetcher<T>,
  context: CacheContext | null | undefined,
  opts: CachedQueryOptions<T> | undefined,
  prev: CacheEntry<T>,
  policy: ResolvedCachePolicy
): Promise<void> | undefined {
  const block = backgroundRevalidationBlock(policy.source);
  if (block) {
    recordCacheMetric(block.metric, { namespace, source: policy.source });
    recordCacheMetric('refresh_deferred_source_health', { namespace, source: policy.source });
    return undefined;
  }
  if (!markRevalidating(namespace, key)) {
    recordCacheMetric('background_revalidate_skipped_inflight', { namespace });
    return undefined;
  }
  recordCacheMetric('revalidation_started', { namespace });
  return coalesce(namespace, key, () =>
    fetchAndCommit(namespace, key, fetcher, context, opts, prev, false, true)
  )
    .then(() => {
      recordCacheMetric('revalidation_success', { namespace });
      cacheLog('revalidate success', namespace, key);
    })
    .catch((e) => {
      recordCacheMetric('revalidation_failure', { namespace });
      cacheLog('revalidate failed', namespace, key, (e as Error)?.message);
    })
    .finally(() => unmarkRevalidating(namespace, key));
}

/** Full-detail variant of cachedQuery (status, meta, background revalidation handle). */
export async function cachedQueryResult<T>(
  namespace: string,
  key: string,
  fetcher: QueryFetcher<T>,
  context?: CacheContext | null,
  opts?: CachedQueryOptions<T>
): Promise<CachedQueryResultWithRevalidation<T>> {
  const policy = resolvePolicy(namespace, context);
  const force = opts?.force === true;
  const read = await cacheService.get<T>(namespace, key, context);

  if (!force && read.hit && read.status === 'negative') {
    recordCacheMetric('request_avoided_negative', { namespace, source: policy.source });
    return { data: null, status: 'negative', source: 'cache', revalidating: false };
  }

  const hasData = read.hit && read.data != null && read.meta != null;
  const prev: CacheEntry<T> | null = hasData ? { meta: read.meta!, data: read.data as T } : null;

  if (!force && prev && isServableWithoutFetch(read.status)) {
    recordCacheMetric('request_avoided_fresh', { namespace, source: policy.source });
    return { data: prev.data, status: read.status, meta: prev.meta, source: 'cache', revalidating: false };
  }

  if (!force && prev && read.status === 'stale' && policy.revalidationMode !== 'blocking') {
    if (policy.revalidationMode === 'none') {
      // Optimistic reuse until hard expiry (mappings, slugs).
      recordCacheMetric('request_avoided_fresh', { namespace, source: policy.source });
      return { data: prev.data, status: 'stale', meta: prev.meta, source: 'cache', revalidating: false };
    }
    const revalidation = startBackgroundRevalidation(
      namespace,
      key,
      fetcher,
      context,
      opts,
      prev,
      policy
    );
    return {
      data: prev.data,
      status: 'stale',
      meta: prev.meta,
      source: 'cache',
      revalidating: revalidation != null,
      revalidation,
    };
  }

  // expired / miss / forced / blocking-mode stale
  if (!force && prev && !isSourceUsable(policy.source) && allowStale(policy, opts)) {
    recordCacheMetric('stale_served_while_rate_limited', { namespace, source: policy.source });
    recordCacheMetric('request_avoided_source_health', { namespace, source: policy.source });
    return { data: prev.data, status: read.status, meta: prev.meta, source: 'stale-fallback', revalidating: false };
  }

  try {
    const out = await coalesce(namespace, key, () =>
      fetchAndCommit(namespace, key, fetcher, context, opts, prev, !force)
    );
    const status = out.meta ? evaluateCacheStatus(out.meta, out.data) : 'fresh';
    return { data: out.data, status, meta: out.meta, source: 'network', revalidating: false };
  } catch (e) {
    if (prev && allowStale(policy, opts)) {
      recordCacheMetric('stale_served_on_error', { namespace, source: policy.source });
      return {
        data: prev.data,
        status: read.status,
        meta: prev.meta,
        source: 'stale-fallback',
        revalidating: false,
        error: e,
      };
    }
    throw e;
  }
}

/**
 * Read-through cache. Resolves to cached or fetched data; null only when a negative entry
 * short-circuits the query.
 */
export async function cachedQuery<T>(
  namespace: string,
  key: string,
  fetcher: QueryFetcher<T>,
  context?: CacheContext | null,
  opts?: CachedQueryOptions<T>
): Promise<T | null> {
  return (await cachedQueryResult(namespace, key, fetcher, context, opts)).data;
}

// ---- Plain helpers for non-hook callers ----

/** Cached data only if fresh/immutable (no request). */
export async function getCachedFresh<T>(
  namespace: string,
  key: string,
  context?: CacheContext | null
): Promise<T | null> {
  const r = await cacheService.get<T>(namespace, key, context);
  return r.hit && r.data != null && isServableWithoutFetch(r.status) ? (r.data as T) : null;
}

/** Cached data in any state plus its status (no request). */
export async function getCachedAny<T>(
  namespace: string,
  key: string,
  context?: CacheContext | null
): Promise<{ data: T | null; status: CachedQueryResult<T>['status'] }> {
  const r = await cacheService.get<T>(namespace, key, context);
  if (!r.hit) return { data: null, status: 'miss' };
  return { data: r.data as T | null, status: r.status };
}

/** Synchronous memory read (null if not in memory). */
export function peekCached<T>(namespace: string, key: string): { data: T | null; status: string } | null {
  const p = cacheService.peek<T>(namespace, key);
  return p ? { data: p.data, status: p.status } : null;
}

/**
 * Mark an entry stale now (next read revalidates). For "re-resolve on failure" of
 * optimistic mappings and for explicit invalidation.
 */
export async function markStale(namespace: string, key: string): Promise<void> {
  const r = await cacheService.get(namespace, key);
  if (!r.hit || !r.meta || r.data == null) return;
  const n = now();
  cacheService.updateEntryTiming(
    { meta: r.meta, data: r.data },
    { softExpiresAt: n - 1, immutable: false, ttlMultiplier: 1 }
  );
}

/**
 * Pull-to-refresh for non-hook callers: forced fetch at most once per 60 s per key;
 * inside the window it behaves like a normal (non-forced) cachedQuery.
 */
export async function refreshCachedQuery<T>(
  namespace: string,
  key: string,
  fetcher: QueryFetcher<T>,
  context?: CacheContext | null,
  opts?: CachedQueryOptions<T>
): Promise<CachedQueryResultWithRevalidation<T>> {
  const force = tryAcquireForcedRefetch(namespace, key);
  return cachedQueryResult(namespace, key, fetcher, context, { ...opts, force });
}
