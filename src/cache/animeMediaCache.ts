/**
 * Anime media cache with stable/volatile split.
 * Stable segment stored long-lived; volatile segment refreshable.
 */

import * as cacheService from "./cacheService";
import {
  splitAnilistMedia,
  recomposeAnilistMedia,
  type AnilistMediaFull,
  type AnilistMediaStable,
  type AnilistMediaVolatile,
} from "./utils/anilistMediaSplit";

const STABLE_NS = "ANIME_MEDIA_STABLE";
const VOLATILE_NS = "ANIME_MEDIA_VOLATILE";

function stableKey(malId: number): string {
  return `stable:${malId}`;
}

function volatileKey(malId: number): string {
  return `volatile:${malId}`;
}

/**
 * Get merged anime media. Reads stable + volatile and recomposes.
 * Falls back to legacy ANILIST_MEDIA and migrates on read.
 */
export async function getAnimeMedia(
  malId: number,
  context?: { isCompletedSeries?: boolean; isAiringSeries?: boolean }
): Promise<AnilistMediaFull | null> {
  const sk = stableKey(malId);
  const vk = volatileKey(malId);

  const [stableRes, volatileRes] = await Promise.all([
    cacheService.get<AnilistMediaStable>(STABLE_NS, sk, context),
    cacheService.get<AnilistMediaVolatile>(VOLATILE_NS, vk, context),
  ]);

  const stable =
    stableRes.hit && stableRes.data
      ? (stableRes.data as AnilistMediaStable)
      : null;

  if (stable) {
    const volatile =
      volatileRes.hit && volatileRes.data
        ? (volatileRes.data as AnilistMediaVolatile)
        : null;
    return recomposeAnilistMedia(stable, volatile ?? undefined);
  }

  const legacy = await cacheService.get<AnilistMediaFull>("ANILIST_MEDIA", String(malId), context);
  if (legacy.hit && legacy.data) {
    const full = legacy.data as AnilistMediaFull;
    await setAnimeMedia(malId, full, context);
    await cacheService.remove("ANILIST_MEDIA", String(malId));
    return full;
  }

  return null;
}

type MediaContext = { isCompletedSeries?: boolean; isAiringSeries?: boolean };

/**
 * How a write combines with what is already stored:
 * - 'prefer-new' (default): fields present in the new payload win, fields it lacks are kept.
 *   A feed fragment (Home) can refresh score/status without erasing the genres, rankings and
 *   review/recommendation totals the details screen fetched, which would force a details refetch.
 * - 'fill-missing': only stable fields the stored record lacks are added; the volatile segment is
 *   never written (Discover cards carry trimmed descriptions, a subset of fields and no airing
 *   timing; they must never overwrite details data or make stale airing info look fresh).
 */
export type MediaMergeMode = 'prefer-new' | 'fill-missing';

function definedOnly<T extends object>(o: T | null | undefined): Partial<T> {
  const out: Partial<T> = {};
  if (!o) return out;
  for (const [k, v] of Object.entries(o)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

function mergeSegment<T extends object>(prev: T | null, next: T, mode: MediaMergeMode): T {
  if (!prev) return next;
  return (mode === 'fill-missing'
    ? { ...definedOnly(next), ...definedOnly(prev) }
    : { ...definedOnly(prev), ...definedOnly(next) }) as T;
}

async function buildMergedItems(
  malId: number,
  media: AnilistMediaFull,
  context: MediaContext | undefined,
  mode: MediaMergeMode
): Promise<cacheService.SetManyItem[]> {
  const { stable, volatile } = splitAnilistMedia(media);
  const [sRes, vRes] = await Promise.all([
    cacheService.get<AnilistMediaStable>(STABLE_NS, stableKey(malId), null, { quiet: true }),
    mode === 'fill-missing'
      ? Promise.resolve(null)
      : cacheService.get<AnilistMediaVolatile>(VOLATILE_NS, volatileKey(malId), null, { quiet: true }),
  ]);
  const prevStable = sRes.hit && sRes.data ? (sRes.data as AnilistMediaStable) : null;
  const prevVolatile = vRes?.hit && vRes.data ? (vRes.data as AnilistMediaVolatile) : null;
  const ctx = context;
  const items: cacheService.SetManyItem[] = [];
  const mergedStable = mergeSegment(prevStable, stable, mode);
  // fill-missing with nothing new to add: skip the write (no index flush, keeps the entry's timing).
  const addsNothing =
    mode === 'fill-missing' &&
    prevStable != null &&
    Object.keys(definedOnly(stable)).every((k) => (prevStable as Record<string, unknown>)[k] !== undefined);
  if (!addsNothing) {
    items.push({ namespace: STABLE_NS, key: stableKey(malId), data: mergedStable, context: ctx, overrides: { immutable: true } });
  }
  // fill-missing writers (Discover cards) never write the volatile segment: status / score / airing
  // from a card carry no airing-based expiry and would look fresh to the details revalidator.
  if (mode !== 'fill-missing' && Object.keys(definedOnly(volatile)).length > 0) {
    items.push({ namespace: VOLATILE_NS, key: volatileKey(malId), data: mergeSegment(prevVolatile, volatile, mode), context: ctx });
  }
  return items;
}

/**
 * Store anime media using stable/volatile split, merged into any stored record (see MediaMergeMode).
 */
export async function setAnimeMedia(
  malId: number,
  media: AnilistMediaFull,
  context?: MediaContext,
  mode: MediaMergeMode = 'prefer-new'
): Promise<void> {
  const items = await buildMergedItems(malId, media, context, mode);
  if (items.length) await cacheService.setMany(items);
}

/**
 * Batched variant of setAnimeMedia: one setMany (one storage multiSet, one index flush) for
 * any number of media. Duplicate malIds in the batch are written once (first wins).
 */
export async function setAnimeMediaMany(
  items: ReadonlyArray<{ malId: number; media: AnilistMediaFull }>,
  context?: MediaContext,
  mode: MediaMergeMode = 'prefer-new'
): Promise<void> {
  const seen = new Set<number>();
  const unique = items.filter(({ malId }) => {
    if (malId == null || seen.has(malId)) return false;
    seen.add(malId);
    return true;
  });
  const batches = await Promise.all(unique.map(({ malId, media }) => buildMergedItems(malId, media, context, mode)));
  const batch = batches.flat();
  if (batch.length) await cacheService.setMany(batch);
}
