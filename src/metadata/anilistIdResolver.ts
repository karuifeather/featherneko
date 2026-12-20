/**
 * MAL id -> AniList id without AniList. Direct streaming providers resolve shows by AniList id,
 * but records loaded through the Jikan / Kitsu fallback (AniList outage) only carry a MAL id.
 *
 * Order: memory -> persisted ID_MAPPING entity -> local anime row -> cached AniList record (all
 * offline), then ani.zip (`?mal_id=`) and Kitsu's mapping records (MAL -> Kitsu anime -> its
 * anilist/anime mapping). Hits are persisted (ID_MAPPING both ways + local anime row) so they
 * survive restarts. Misses are remembered in memory only for a few minutes: a miss during an
 * outage must not stick.
 */

import { fetchWithSourceHealth } from "@/cache/fetchWithSourceHealth";
import { getMapping, setMapping } from "@/entities/mappingEntityStore";
import { directFetchJson } from "@/utils/direct/http";
import { setShowMatch } from "@/utils/direct/showMatchCache";
import type { AniZipMappingData } from "@/utils/direct/types";
import { resolveKitsuAnimeId } from "@/utils/kitsuResolver";
import { getLocalAnime, mergeLocalAnime } from "@/utils/localDb";
import { readCachedAnilistDetails } from "./anilistAdapter";

const KITSU_BASE = "https://kitsu.io/api/edge";
export const MISS_TTL_MS = 5 * 60 * 1000;

const mem = new Map<number, number>();
const misses = new Map<number, number>();
const inflight = new Map<number, Promise<number | null>>();

/** Test hook: drop the in-memory layer (simulates an app restart). */
export function resetAnilistIdResolverForTests(): void {
  mem.clear();
  misses.clear();
  inflight.clear();
}

const validId = (n: unknown): number | null => {
  const v = typeof n === "string" ? Number(n) : n;
  return typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;
};

/** Offline sources only: memory, ID_MAPPING, local anime row, cached AniList record. */
export async function getKnownAnilistId(malId: number): Promise<number | null> {
  const hit = mem.get(malId);
  if (hit) return hit;
  const mapped = validId(
    (await getMapping("mal", malId).catch(() => null))?.anilistId,
  );
  if (mapped) {
    mem.set(malId, mapped);
    return mapped;
  }
  const local = validId(
    (await getLocalAnime(malId).catch(() => null))?.anilistId,
  );
  const cached =
    local ??
    validId(
      (await readCachedAnilistDetails(malId).catch(() => null))?.details
        ?.anilistId,
    );
  if (cached) await remember(malId, cached);
  return cached;
}

async function remember(malId: number, anilistId: number): Promise<void> {
  mem.set(malId, anilistId);
  misses.delete(malId);
  await Promise.all([
    setMapping("mal", malId, { malId, anilistId }).catch(() => {}),
    setMapping("anilist", anilistId, { malId, anilistId }).catch(() => {}),
    mergeLocalAnime(malId, { anilistId }).catch(() => {}),
  ]);
}

/** ani.zip by MAL id; also seeds the by-AniList-id cache buildDirectContext reads. */
export async function anilistIdFromAniZip(
  malId: number,
): Promise<number | null> {
  const data = await directFetchJson<AniZipMappingData>(
    `https://api.ani.zip/mappings?mal_id=${malId}`,
    undefined,
    10000,
  );
  const m = data?.mappings ?? {};
  // Guard against ani.zip answering for another show.
  const echoed = validId(m.mal_id);
  if (echoed != null && echoed !== malId) return null;
  const id = validId(m.anilist_id);
  if (id) await setShowMatch(`np-anizip:${id}`, data).catch(() => {});
  return id;
}

interface KitsuMappingRow {
  type?: string;
  attributes?: { externalSite?: string; externalId?: string };
}

/** Kitsu: MAL mapping -> Kitsu anime -> that anime's anilist/anime mapping. */
export async function anilistIdFromKitsu(
  malId: number,
): Promise<number | null> {
  const kitsu = await resolveKitsuAnimeId({ idMal: malId });
  if (!kitsu?.kitsuId) return null;
  const url =
    `${KITSU_BASE}/anime/${encodeURIComponent(kitsu.kitsuId)}` +
    `?include=mappings&fields[anime]=mappings`;
  const res = await fetchWithSourceHealth<{ included?: KitsuMappingRow[] }>(
    url,
    { timeout: 10000, source: "kitsu" },
  );
  const row = (res.data?.included ?? []).find(
    (x) =>
      x?.type === "mappings" && x.attributes?.externalSite === "anilist/anime",
  );
  return validId(row?.attributes?.externalId);
}

async function resolveUncached(malId: number): Promise<number | null> {
  const known = await getKnownAnilistId(malId);
  if (known) return known;
  const missAt = misses.get(malId);
  if (missAt && Date.now() - missAt < MISS_TTL_MS) return null;
  for (const source of [anilistIdFromAniZip, anilistIdFromKitsu]) {
    try {
      const id = await source(malId);
      if (id) {
        await remember(malId, id);
        return id;
      }
    } catch {
      // next source
    }
  }
  misses.set(malId, Date.now());
  return null;
}

/**
 * AniList id for a MAL id, independent of AniList availability. Null when no source knows it.
 * Concurrent calls for one id share a single resolution.
 */
export function resolveAnilistIdFromMal(
  malId: number | null | undefined,
): Promise<number | null> {
  const id = validId(malId);
  if (!id) return Promise.resolve(null);
  const hit = mem.get(id);
  if (hit) return Promise.resolve(hit);
  const pending = inflight.get(id);
  if (pending) return pending;
  const p = resolveUncached(id).finally(() => inflight.delete(id));
  inflight.set(id, p);
  return p;
}

/**
 * AniList id for a selected-anime record (AniList-shaped: `id` = AniList id, `idMal`): its own
 * id when it has one, else mapped from the MAL id (fallback records). Never throws.
 */
export async function resolvePlaybackAnilistId(
  record: { id?: unknown; idMal?: unknown } | null | undefined,
): Promise<number | null> {
  const own = validId(record?.id);
  if (own) return own;
  return resolveAnilistIdFromMal(validId(record?.idMal)).catch(() => null);
}
