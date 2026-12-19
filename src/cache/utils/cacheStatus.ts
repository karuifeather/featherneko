/**
 * Central cache status evaluator. Classifies entries as fresh, stale, expired, etc.
 */

import type { CacheEntryMeta, CacheStatus } from '../types';
import { now } from './clock';

/** True when the status can be served without any request. */
export function isServableWithoutFetch(status: CacheStatus): boolean {
  return status === 'fresh' || status === 'immutable';
}

export function evaluateCacheStatus(meta: CacheEntryMeta | null, rawData: unknown): CacheStatus {
  if (!meta || rawData === undefined) return 'broken';

  if (meta.negative) {
    const hard = meta.hardExpiresAt ?? 0;
    if (now() <= hard) return 'negative';
    return 'expired';
  }

  const n = now();

  // Immutable = never stale, but still bounded by hardExpiresAt when one is set.
  if (meta.immutable) {
    if (meta.hardExpiresAt != null && n > meta.hardExpiresAt) return 'expired';
    return 'immutable';
  }

  const soft = meta.softExpiresAt ?? 0;
  const hard = meta.hardExpiresAt ?? 0;

  if (n <= soft) return 'fresh';
  if (n <= hard) return 'stale';
  return 'expired';
}
