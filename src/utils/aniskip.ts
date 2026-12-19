/**
 * AniSkip (api.aniskip.com v2) skip-times: intro / outro / recap segments keyed by MAL id + episode.
 * Fails silently; no data means no segments (never fabricated).
 */

import { fetchJsonWithSourceHealth } from '@/cache/fetchWithSourceHealth';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { cachedQuery } from '@/cache/query/cachedQuery';
import { fetched, notModified, type QueryFetcher } from '@/cache/query/types';

export type SkipType = 'op' | 'ed' | 'recap' | 'mixed-op' | 'mixed-ed';
export interface SkipSegment {
  type: SkipType;
  start: number;
  end: number;
}

const VALID_TYPES: readonly string[] = ['op', 'ed', 'recap', 'mixed-op', 'mixed-ed'];
const FOUND_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const EMPTY_TTL_MS = 24 * 60 * 60 * 1000;
const memory = new Map<string, SkipSegment[]>();

export function aniskipUrl(malId: number, episode: number): string {
  return (
    `https://api.aniskip.com/v2/skip-times/${malId}/${episode}` +
    '?types[]=op&types[]=ed&types[]=recap&types[]=mixed-op&types[]=mixed-ed&episodeLength=0'
  );
}

/** Pure parser of the v2 response. Tolerates garbage; sorts by start; drops invalid intervals. */
export function parseAniskipResponse(json: unknown): SkipSegment[] {
  const results = (json as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return [];
  const out: SkipSegment[] = [];
  for (const r of results) {
    const type = (r as { skipType?: unknown })?.skipType;
    const iv = (r as { interval?: { startTime?: unknown; endTime?: unknown } })?.interval;
    const start = Number(iv?.startTime);
    const end = Number(iv?.endTime);
    if (typeof type !== 'string' || !VALID_TYPES.includes(type)) continue;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) continue;
    out.push({ type: type as SkipType, start, end });
  }
  return out.sort((a, b) => a.start - b.start);
}

const NS = 'ANISKIP_SEGMENTS';
const LEGACY_PREFIX = 'featherneko_aniskip_';

function isHttp404(err: unknown): boolean {
  const e = err as { status?: number; response?: { status?: number } } | null;
  return e?.status === 404 || e?.response?.status === 404;
}

export function resetAniskipMemoryForTests(): void {
  memory.clear();
  legacySweep = null;
}

/**
 * One-time removal of the pre-cache-layer `featherneko_aniskip_*` keys (one per episode,
 * never evicted, not removed by "clear cache"). Segments are refetched once on demand.
 */
let legacySweep: Promise<void> | null = null;
function sweepLegacyKeys(): Promise<void> {
  if (!legacySweep) {
    legacySweep = (async () => {
      try {
        const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(LEGACY_PREFIX));
        if (keys.length) await AsyncStorage.multiRemove(keys);
      } catch {
        // retry next launch
      }
    })();
  }
  return legacySweep;
}

/**
 * Skip segments for one episode. Cached in ANISKIP_SEGMENTS (7 d when found, 1 d when empty,
 * stale copies served while an ETag revalidation runs in the background). Never throws.
 */
export async function fetchSkipSegments(
  malId: number,
  episode: number,
  signal?: AbortSignal
): Promise<SkipSegment[]> {
  const key = `${malId}-${episode}`;
  const mem = memory.get(key);
  if (mem) return mem;
  void sweepLegacyKeys();

  const fetcher: QueryFetcher<SkipSegment[]> = async (prev) => {
    try {
      const res = await fetchJsonWithSourceHealth<unknown>(aniskipUrl(malId, episode), {
        source: 'aniskip',
        signal,
        headers: prev?.validator?.etag ? { 'If-None-Match': prev.validator.etag } : undefined,
      });
      if (res.status === 304 && prev) return notModified(prev.validator);
      const etag = res.headers?.get?.('etag') ?? undefined;
      return fetched(parseAniskipResponse(res.data), etag ? { etag } : undefined);
    } catch (err) {
      // 404 = AniSkip has no data for this episode: a real (empty) answer, cached 1 d.
      if (isHttp404(err)) return fetched<SkipSegment[]>([]);
      throw err;
    }
  };

  try {
    const segments =
      (await cachedQuery<SkipSegment[]>(NS, key, fetcher, null, {
        validate: Array.isArray,
        expiryFrom: (d, _c, nowMs) => ({ softExpiresAt: nowMs + (d.length ? FOUND_TTL_MS : EMPTY_TTL_MS) }),
      })) ?? [];
    memory.set(key, segments);
    return segments;
  } catch {
    return []; // source down and nothing cached: no segments (never fabricated)
  }
}
