/**
 * Per `ns:key` subscribe/notify. Fired by cacheService.set / cachedQuery revalidation only
 * when the stored content actually changed (content hash differs), so a background refresh
 * that finds identical data never re-renders subscribers.
 */

import type { CacheEntryMeta } from '../types';
import { recordCacheMetric } from '../metrics';

export type CacheListener<T = unknown> = (data: T, meta: CacheEntryMeta) => void;

const listeners = new Map<string, Set<CacheListener<any>>>();

function k(namespace: string, key: string): string {
  return `${namespace}:${key}`;
}

/** Subscribe to changes of one entry. Returns an unsubscribe function. */
export function subscribe<T = unknown>(
  namespace: string,
  key: string,
  cb: CacheListener<T>
): () => void {
  const id = k(namespace, key);
  let set = listeners.get(id);
  if (!set) {
    set = new Set();
    listeners.set(id, set);
  }
  set.add(cb);
  return () => {
    const s = listeners.get(id);
    if (!s) return;
    s.delete(cb);
    if (s.size === 0) listeners.delete(id);
  };
}

export function hasSubscribers(namespace: string, key: string): boolean {
  return (listeners.get(k(namespace, key))?.size ?? 0) > 0;
}

/** Notify subscribers of new data. Listener errors are isolated. */
export function notify<T>(namespace: string, key: string, data: T, meta: CacheEntryMeta): void {
  const set = listeners.get(k(namespace, key));
  if (!set || set.size === 0) return;
  recordCacheMetric('notify_fired', { namespace });
  for (const cb of [...set]) {
    try {
      cb(data, meta);
    } catch {
      /* a broken listener must not break the cache */
    }
  }
}

/** Tests / clear-all. */
export function clearSubscribers(): void {
  listeners.clear();
}
