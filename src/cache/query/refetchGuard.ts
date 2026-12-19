/**
 * Pull-to-refresh guard: a forced refetch is allowed at most once per window per ns:key.
 */

import { now } from '../utils/clock';
import { recordCacheMetric } from '../metrics';

export const FORCED_REFETCH_WINDOW_MS = 60 * 1000;

const lastForced = new Map<string, number>();

/**
 * Returns true (and records the attempt) when a forced refetch may run now; false when the
 * previous forced refetch for this key was less than `windowMs` ago.
 */
export function tryAcquireForcedRefetch(
  namespace: string,
  key: string,
  windowMs: number = FORCED_REFETCH_WINDOW_MS
): boolean {
  const id = `${namespace}:${key}`;
  const n = now();
  const last = lastForced.get(id);
  if (last != null && n - last < windowMs) {
    recordCacheMetric('refetch_throttled', { namespace });
    return false;
  }
  lastForced.set(id, n);
  return true;
}

export function clearRefetchGuards(): void {
  lastForced.clear();
}
