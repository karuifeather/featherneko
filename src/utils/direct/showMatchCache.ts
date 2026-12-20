/**
 * Persistent provider show-identity / slug / AniZip mapping cache (plan Phase 4, section 9.7).
 *
 * - Memory layer in front of the persistent response cache (PROVIDER_SHOW_MAP: soft 30 d, hard 90 d).
 * - Optimistic reuse: a stored match is trusted until a use fails; the caller then invalidates it
 *   and re-resolves once (see `invalidateShowMatchOnce`).
 * - Misses are negative-cached with escalating backoff (1 h -> 6 h -> 24 h -> 7 d) so an unmappable
 *   show stops costing 2-3 provider requests per attempt. Network errors are never recorded as misses.
 */

import * as cacheService from '@/cache/cacheService';
import { MS } from '@/cache/policies';

export const PROVIDER_SHOW_NS = 'PROVIDER_SHOW_MAP';
export const MISS_BACKOFF_MS: readonly number[] = [1 * MS.hour, 6 * MS.hour, 24 * MS.hour, 7 * MS.day];
/** Do not re-resolve the same key after a failed use more than once per this window. */
export const INVALIDATE_GUARD_MS = 6 * MS.hour;

export class ShowMatchMissError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ShowMatchMissError';
  }
}

interface MissRecord {
  misses: number;
  retryAt: number;
}

const memory = new Map<string, unknown>();
/** Keys whose current value was served from cache (not freshly resolved) since last cleared. */
const servedFromCache = new Set<string>();
const lastInvalidatedAt = new Map<string, number>();

const missKey = (key: string) => `miss:${key}`;

export function resetShowMatchStateForTests(): void {
  memory.clear();
  servedFromCache.clear();
  lastInvalidatedAt.clear();
}

/** Returns the stored value, null on miss. Throws ShowMatchMissError while a backoff miss is active. */
export async function getShowMatch<T>(key: string, opts?: { markServed?: boolean }): Promise<T | null> {
  const markServed = opts?.markServed !== false;
  if (memory.has(key)) {
    if (markServed) servedFromCache.add(key);
    return memory.get(key) as T;
  }
  try {
    const hit = await cacheService.get<T>(PROVIDER_SHOW_NS, key);
    if (hit.hit && hit.data != null && hit.status !== 'expired' && hit.status !== 'broken' && hit.status !== 'negative') {
      memory.set(key, hit.data);
      if (markServed) servedFromCache.add(key);
      return hit.data;
    }
    const miss = await cacheService.get<MissRecord>(PROVIDER_SHOW_NS, missKey(key));
    if (miss.hit && miss.data && miss.status !== 'expired' && miss.status !== 'broken' && miss.data.retryAt > Date.now()) {
      throw new ShowMatchMissError(`Cached miss for ${key}; retry after ${new Date(miss.data.retryAt).toISOString()}`);
    }
  } catch (e) {
    if (e instanceof ShowMatchMissError) throw e;
    // storage failure: behave as a cache miss
  }
  return null;
}

export async function setShowMatch<T>(key: string, value: T): Promise<void> {
  memory.set(key, value);
  servedFromCache.delete(key);
  try {
    await cacheService.set(PROVIDER_SHOW_NS, key, value);
    await cacheService.remove(PROVIDER_SHOW_NS, missKey(key));
  } catch {
    // memory layer still holds it
  }
}

/** Record a "no confident match" miss with escalating backoff and return the error to throw. */
export async function showMiss(key: string, message: string): Promise<ShowMatchMissError> {
  try {
    const prev = await cacheService.get<MissRecord>(PROVIDER_SHOW_NS, missKey(key));
    const n = (prev.hit && prev.data && prev.status !== 'broken' ? prev.data.misses : 0) + 1;
    const wait = MISS_BACKOFF_MS[Math.min(n - 1, MISS_BACKOFF_MS.length - 1)];
    await cacheService.set<MissRecord>(PROVIDER_SHOW_NS, missKey(key), { misses: n, retryAt: Date.now() + wait });
  } catch {
    // ignore storage errors
  }
  return new ShowMatchMissError(message);
}

export async function invalidateShowMatch(key: string): Promise<void> {
  memory.delete(key);
  servedFromCache.delete(key);
  try {
    await cacheService.remove(PROVIDER_SHOW_NS, key);
  } catch {
    // ignore
  }
}

/** Forget the "served from cache" flag before a provider call so the flag reflects only that call. */
export function clearServedFlag(key: string): void {
  servedFromCache.delete(key);
}

/**
 * After a failed use: if the identity came from cache and we have not already re-resolved it
 * within the guard window, drop it and return true (caller retries once, which re-resolves).
 */
export async function invalidateShowMatchOnce(key: string, now: number = Date.now()): Promise<boolean> {
  if (!servedFromCache.has(key)) return false;
  const last = lastInvalidatedAt.get(key);
  if (last != null && now - last < INVALIDATE_GUARD_MS) return false;
  lastInvalidatedAt.set(key, now);
  await invalidateShowMatch(key);
  return true;
}

/**
 * After a stream from this identity failed to PLAY: drop it so the next use re-resolves, whether or
 * not it was served from cache (playback happens after the served flag was consumed). Shares the
 * INVALIDATE_GUARD_MS window with invalidateShowMatchOnce so a flaky stream can't force a re-resolve
 * on every play. Returns true if dropped.
 */
export async function invalidateShowMatchAfterPlaybackFailure(key: string, now: number = Date.now()): Promise<boolean> {
  const last = lastInvalidatedAt.get(key);
  if (last != null && now - last < INVALIDATE_GUARD_MS) return false;
  lastInvalidatedAt.set(key, now);
  await invalidateShowMatch(key);
  return true;
}
