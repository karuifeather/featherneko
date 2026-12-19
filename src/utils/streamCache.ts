/**
 * Short-TTL in-memory cache for resolved stream URLs (debrid / direct / Kuhi).
 * Avoids re-hitting debrid or scraping endpoints when switching back to a recently loaded episode.
 */

import type { StreamResult } from '@/utils/streamingApi';

const DEBRID_TTL_MS = 20 * 60 * 1000;
const DIRECT_TTL_MS = 5 * 60 * 1000;

const streamResultCache = new Map<string, { expiresAt: number; value: StreamResult }>();

export function buildStreamCacheKey(parts: {
  mode: string;
  animeKey: string;
  episode: number;
  audio: 'sub' | 'dub';
  extra?: string;
}): string {
  return `${parts.mode}:${parts.animeKey}:${parts.episode}:${parts.audio}:${parts.extra ?? ''}`;
}

export function getCachedStreamResult(key: string): StreamResult | null {
  const entry = streamResultCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    streamResultCache.delete(key);
    return null;
  }
  return entry.value;
}

export function setCachedStreamResult(key: string, value: StreamResult, isDebrid: boolean): void {
  const ttl = isDebrid ? DEBRID_TTL_MS : DIRECT_TTL_MS;
  streamResultCache.set(key, { expiresAt: Date.now() + ttl, value });
}

export function clearResolvedStreamCache(): void {
  streamResultCache.clear();
}

/** Drop one cached result (e.g. after the stream failed to play). */
export function deleteCachedStreamResult(key: string): void {
  streamResultCache.delete(key);
}
