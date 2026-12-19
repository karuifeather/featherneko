/**
 * Batched AniList revalidation of the volatile media segment (plan section 9.4).
 *
 * Callers ask for a refresh of one MAL id; ids requested within a short window are merged
 * into ONE `Page(idMal_in: [...])` query that requests only volatile fields (status,
 * episodes, endDate, nextAiringEpisode, scores, popularity, rankings, stats), at background
 * priority, at most BATCH_MAX_IDS per request. Results are merged into the cached volatile
 * segment (and into the stable entry when status / episodes / endDate changed), so
 * subscribers of those keys (the details screen) update through `subscribe`.
 */

import * as cacheService from '../cacheService';
import { postJsonWithSourceHealth } from '../fetchWithSourceHealth';
import { AIRING_GRACE_MS, MIN_DATA_SOFT_TTL_MS, MS, expiryAfterAiring } from '../policies';
import { isServableWithoutFetch } from '../utils/cacheStatus';
import { splitAnilistMedia, type AnilistMediaStable, type AnilistMediaVolatile } from '../utils/anilistMediaSplit';
import type { ExpiryFrom } from '../types';
import { recordCacheMetric } from '../metrics';
import { backgroundRevalidationBlock } from './sourceGate';

export const STABLE_NS = 'ANIME_MEDIA_STABLE';
export const VOLATILE_NS = 'ANIME_MEDIA_VOLATILE';
export const stableKey = (malId: number) => `stable:${malId}`;
export const volatileKey = (malId: number) => `volatile:${malId}`;

export const BATCH_MAX_IDS = 25;
export const DEFAULT_BATCH_WINDOW_MS = 300;
/** After a failed batch, do not re-request the same id for this long. */
const FAILURE_COOLDOWN_MS = 60 * 1000;
const ANILIST_URL = 'https://graphql.anilist.co';

export const VOLATILE_BATCH_QUERY = `
  query ($ids: [Int], $perPage: Int) {
    Page(perPage: $perPage) {
      media(idMal_in: $ids, type: ANIME) {
        idMal
        status
        episodes
        endDate { day month year }
        nextAiringEpisode { episode airingAt timeUntilAiring }
        averageScore
        meanScore
        popularity
        favourites
        trending
        rankings { rank context allTime year season }
        stats { statusDistribution { amount status } }
      }
    }
  }
`;

type DateParts = { day?: number | null; month?: number | null; year?: number | null } | null | undefined;

export interface VolatileExpiryInfo {
  status?: string | null;
  startDate?: DateParts;
}

/**
 * Data-driven expiry for the volatile segment:
 *  - airing: just after nextAiringEpisode.airingAt (+ grace), capped at 7 d
 *  - NOT_YET_RELEASED with a full startDate: just after the start date
 *  - otherwise null -> context TTLs (airing 6 h, finished 7 d, see ANIME_MEDIA_VOLATILE)
 */
export function volatileExpiryFor(info: VolatileExpiryInfo): ExpiryFrom<AnilistMediaVolatile> {
  return (data, _ctx, nowMs) => {
    const byAiring = expiryAfterAiring(data?.nextAiringEpisode?.airingAt, nowMs, 7 * MS.day);
    if (byAiring) return byAiring;
    if (info.status === 'NOT_YET_RELEASED') {
      const d = info.startDate;
      if (d?.year && d.month && d.day) {
        const target = new Date(d.year, d.month - 1, d.day).getTime() + AIRING_GRACE_MS;
        if (target > nowMs) {
          return { softExpiresAt: Math.min(Math.max(target, nowMs + MIN_DATA_SOFT_TTL_MS), nowMs + 7 * MS.day) };
        }
      }
    }
    return null;
  };
}

/** Write the volatile segment with data-driven expiry. */
export async function writeVolatileSegment(
  malId: number,
  volatile: AnilistMediaVolatile,
  info: VolatileExpiryInfo
): Promise<void> {
  await cacheService.set(
    VOLATILE_NS,
    volatileKey(malId),
    volatile,
    info.status ? { animeStatus: info.status } : undefined,
    undefined,
    { expiryFrom: volatileExpiryFor(info) }
  );
}

/** True when the volatile segment is missing, stale or expired. */
export async function isVolatileStale(malId: number): Promise<boolean> {
  const r = await cacheService.get<AnilistMediaVolatile>(VOLATILE_NS, volatileKey(malId));
  return !r.hit || r.data == null || !isServableWithoutFetch(r.status);
}

const STABLE_PATCH_KEYS = ['status', 'episodes', 'endDate'] as const;

/** Merge one fresh media object (batch result) into the cached segments. */
export async function applyVolatileUpdate(
  malId: number,
  fresh: Record<string, unknown>
): Promise<void> {
  const { stable: stablePatch, volatile: volatilePatch } = splitAnilistMedia(fresh as never);
  const [sRead, vRead] = await Promise.all([
    cacheService.get<AnilistMediaStable>(STABLE_NS, stableKey(malId)),
    cacheService.get<AnilistMediaVolatile>(VOLATILE_NS, volatileKey(malId)),
  ]);
  const oldStable = (sRead.hit ? sRead.data : null) as AnilistMediaStable | null;
  const oldVolatile = (vRead.hit ? vRead.data : null) as AnilistMediaVolatile | null;

  let status = oldStable?.status ?? null;
  if (oldStable) {
    const changed: Record<string, unknown> = {};
    for (const k of STABLE_PATCH_KEYS) {
      const next = (stablePatch as Record<string, unknown>)[k];
      if (next === undefined) continue;
      if (JSON.stringify(next) !== JSON.stringify((oldStable as Record<string, unknown>)[k])) changed[k] = next;
    }
    if (Object.keys(changed).length > 0) {
      const merged = { ...oldStable, ...changed } as AnilistMediaStable;
      status = merged.status ?? status;
      await cacheService.set(
        STABLE_NS,
        stableKey(malId),
        merged,
        { isStableSegment: true, animeStatus: status ?? undefined },
        { immutable: true }
      );
    }
  } else if (typeof stablePatch.status === 'string') {
    status = stablePatch.status;
  }

  const merged: AnilistMediaVolatile = { ...(oldVolatile ?? {}), ...volatilePatch };
  await writeVolatileSegment(malId, merged, { status, startDate: oldStable?.startDate });
}

// ---- Batching ----

interface Batch {
  ids: Set<number>;
  promise: Promise<void>;
  resolve: () => void;
  timer: ReturnType<typeof setTimeout>;
}

let windowMs = DEFAULT_BATCH_WINDOW_MS;
let open: Batch | null = null;
/** id -> promise of the batch that is (or will be) refreshing it. */
const inflight = new Map<number, Promise<void>>();
const failedUntil = new Map<number, number>();

/** Tests / tuning. */
export function configureVolatileBatch(opts: { windowMs?: number }): void {
  if (opts.windowMs != null) windowMs = opts.windowMs;
}

export function resetVolatileBatchForTests(): void {
  if (open) clearTimeout(open.timer);
  open = null;
  inflight.clear();
  failedUntil.clear();
  windowMs = DEFAULT_BATCH_WINDOW_MS;
}

async function runChunk(ids: number[]): Promise<void> {
  try {
    const res = await postJsonWithSourceHealth<{
      data?: { Page?: { media?: Array<Record<string, unknown> & { idMal?: number }> } };
    }>(
      ANILIST_URL,
      { query: VOLATILE_BATCH_QUERY, variables: { ids, perPage: ids.length } },
      { source: 'anilist', priority: 'background', namespace: VOLATILE_NS }
    );
    const media = res?.data?.data?.Page?.media ?? [];
    for (const m of media) {
      if (typeof m?.idMal !== 'number') continue;
      await applyVolatileUpdate(m.idMal, m);
    }
    recordCacheMetric('revalidation_success', { namespace: VOLATILE_NS });
  } catch {
    recordCacheMetric('revalidation_failure', { namespace: VOLATILE_NS });
    const until = Date.now() + FAILURE_COOLDOWN_MS;
    for (const id of ids) failedUntil.set(id, until);
  }
}

async function runBatch(batch: Batch): Promise<void> {
  const ids = [...batch.ids];
  try {
    const block = backgroundRevalidationBlock('anilist');
    if (block) {
      recordCacheMetric(block.metric, { namespace: VOLATILE_NS, source: 'anilist' });
      recordCacheMetric('refresh_deferred_source_health', { namespace: VOLATILE_NS, source: 'anilist' });
      return;
    }
    for (let i = 0; i < ids.length; i += BATCH_MAX_IDS) {
      recordCacheMetric('revalidation_started', { namespace: VOLATILE_NS });
      await runChunk(ids.slice(i, i + BATCH_MAX_IDS));
    }
  } finally {
    for (const id of ids) inflight.delete(id);
    batch.resolve();
  }
}

/**
 * Request a background refresh of one id's volatile segment. Ids requested within the batch
 * window share one request. Never rejects; resolves when the batch has finished (or was skipped).
 */
export function requestVolatileRefresh(malId: number): Promise<void> {
  if (!Number.isInteger(malId) || malId < 1) return Promise.resolve();
  const existing = inflight.get(malId);
  if (existing) return existing;
  if ((failedUntil.get(malId) ?? 0) > Date.now()) return Promise.resolve();

  if (!open) {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => {
      resolve = r;
    });
    const batch: Batch = {
      ids: new Set(),
      promise,
      resolve,
      timer: setTimeout(() => {
        if (open === batch) open = null;
        void runBatch(batch);
      }, windowMs),
    };
    open = batch;
  }
  open.ids.add(malId);
  inflight.set(malId, open.promise);
  return open.promise;
}

/** Refresh (batched, background) every id whose volatile segment is not fresh. */
export async function ensureVolatileFresh(malIds: number[]): Promise<void> {
  const unique = [...new Set(malIds)];
  const stale = await Promise.all(unique.map((id) => isVolatileStale(id).catch(() => false)));
  const pending = unique.filter((_, i) => stale[i]).map((id) => requestVolatileRefresh(id));
  await Promise.all(pending);
}
