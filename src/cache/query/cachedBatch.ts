/**
 * cachedBatch: read-through cache for "one request answers many ids" endpoints, cached per id.
 *
 * A key made of the whole id set (e.g. 6 seeds sorted) almost never repeats once the set rotates,
 * so every new combination re-downloaded ids it already had. Here each id is its own entry:
 *
 *   fresh / immutable   -> served, no request
 *   stale               -> served now; all stale ids refreshed in ONE background request
 *   missing / expired   -> all of them fetched in ONE blocking request
 *   fetch error         -> expired copies served when available; otherwise those ids are absent
 *
 * Ids the source does not return are stored as `missingValue(id)` (when given) so they are not
 * asked for again until that entry goes stale.
 */

import * as cacheService from '../cacheService';
import { resolvePolicy } from '../policyEngine';
import { isServableWithoutFetch } from '../utils/cacheStatus';
import { runWithPriority } from '../net/priorityContext';
import { backgroundRevalidationBlock, isSourceUsable } from './sourceGate';
import { markRevalidating, unmarkRevalidating } from '../revalidation/revalidator';
import { recordCacheMetric } from '../metrics';

export interface CachedBatchOptions<T> {
  /** Run blocking fetches at background priority (budget yields to foreground screens). */
  background?: boolean;
  /** Value stored for an id the source did not return (null = store nothing). */
  missingValue?: (id: number) => T | null;
}

/** Blocking fetches in flight, by namespace + sorted missing ids. */
const inflightBlocking = new Map<string, Promise<unknown>>();

export async function cachedBatch<T>(
  namespace: string,
  ids: readonly number[],
  keyOf: (id: number) => string,
  fetchMany: (ids: number[]) => Promise<Map<number, T>>,
  opts: CachedBatchOptions<T> = {}
): Promise<Map<number, T>> {
  const unique = [...new Set(ids)];
  const out = new Map<number, T>();
  const fallback = new Map<number, T>();
  const missing: number[] = [];
  const stale: number[] = [];
  const policy = resolvePolicy(namespace);

  const reads = await Promise.all(unique.map((id) => cacheService.get<T>(namespace, keyOf(id))));
  unique.forEach((id, i) => {
    const r = reads[i];
    if (r.hit && r.data != null && isServableWithoutFetch(r.status)) {
      out.set(id, r.data as T);
    } else if (r.hit && r.data != null && r.status === 'stale') {
      out.set(id, r.data as T);
      stale.push(id);
    } else {
      if (r.hit && r.data != null) fallback.set(id, r.data as T);
      missing.push(id);
    }
  });

  const store = async (requested: number[], got: Map<number, T>) => {
    const items: cacheService.SetManyItem[] = [];
    for (const id of requested) {
      const v = got.has(id) ? got.get(id)! : opts.missingValue?.(id) ?? null;
      if (v != null) items.push({ namespace, key: keyOf(id), data: v });
    }
    await cacheService.setMany(items);
  };

  if (missing.length > 0) {
    if (!isSourceUsable(policy.source)) {
      recordCacheMetric('request_avoided_source_health', { namespace, source: policy.source });
      fallback.forEach((v, id) => out.set(id, v));
    } else {
      // Concurrent callers asking for the same missing set share one request.
      const flightKey = `${namespace}:${[...missing].sort((a, b) => a - b).join(',')}`;
      let p = inflightBlocking.get(flightKey) as Promise<Map<number, T>> | undefined;
      if (!p) {
        recordCacheMetric('network_fetch_started', { namespace, source: policy.source });
        p = (opts.background ? runWithPriority('background', () => fetchMany(missing)) : fetchMany(missing))
          .then(async (got) => {
            await store(missing, got);
            return got;
          })
          .finally(() => inflightBlocking.delete(flightKey));
        inflightBlocking.set(flightKey, p);
      }
      try {
        const got = await p;
        for (const id of missing) {
          const v = got.get(id) ?? opts.missingValue?.(id) ?? null;
          if (v != null) out.set(id, v);
        }
      } catch {
        recordCacheMetric('network_fetch_failure', { namespace, source: policy.source });
        fallback.forEach((v, id) => out.set(id, v));
      }
    }
  } else if (stale.length === 0) {
    recordCacheMetric('request_avoided_fresh', { namespace, source: policy.source });
  }

  if (stale.length > 0 && backgroundRevalidationBlock(policy.source) == null) {
    const todo = stale.filter((id) => markRevalidating(namespace, keyOf(id)));
    if (todo.length > 0) {
      recordCacheMetric('revalidation_started', { namespace });
      void runWithPriority('background', () => fetchMany(todo))
        .then((got) => store(todo, got))
        .then(() => recordCacheMetric('revalidation_success', { namespace }))
        .catch(() => recordCacheMetric('revalidation_failure', { namespace }))
        .finally(() => todo.forEach((id) => unmarkRevalidating(namespace, keyOf(id))));
    }
  }

  return out;
}
