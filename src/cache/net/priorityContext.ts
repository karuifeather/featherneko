/**
 * Ambient request priority. cachedQuery sets 'background' while it starts a background
 * revalidation so the central wrapper defers it when the source budget is low, without every
 * fetcher having to thread a flag. Read synchronously at wrapper entry (async fetchers reach the
 * wrapper before their first await), and an explicit `priority` on a request always wins.
 */
import type { RequestPriority } from './sourceRequest';

let current: RequestPriority | undefined;

export function runWithPriority<R>(priority: RequestPriority, fn: () => R): R {
  const prev = current;
  current = priority;
  try {
    return fn();
  } finally {
    current = prev;
  }
}

export function getAmbientPriority(): RequestPriority | undefined {
  return current;
}
