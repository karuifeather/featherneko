/**
 * Fill MAL ids for AniList entries that only carry an AniList id (e.g. the AniList data export).
 * Offline ID_MAPPING cache first, then one batched AniList query per 50 ids. Failures leave the
 * entry unmatched (counted, not imported); hits are remembered in ID_MAPPING.
 */
import { anilistGraphql } from "@/cache/anilistGraphql";
import { getMapping, setMapping } from "@/entities/mappingEntityStore";
import { toPosInt, type ImportEntry } from "./types";

const BATCH = 50;
const QUERY = `query ($ids: [Int]) { Page(perPage: ${BATCH}) { media(id_in: $ids, type: ANIME) {
  id idMal title { romaji english } coverImage { large } } } }`;

interface MediaRow {
  id: number;
  idMal: number | null;
  title?: { romaji?: string | null; english?: string | null };
  coverImage?: { large?: string | null };
}

export async function resolveMissingMalIds(
  entries: ImportEntry[],
): Promise<ImportEntry[]> {
  const out = entries.map((e) => ({ ...e }));
  const pending = out.filter((e) => !e.malId && e.anilistId);
  if (!pending.length) return out;

  const remote: ImportEntry[] = [];
  for (const e of pending) {
    const known = toPosInt(
      (await getMapping("anilist", e.anilistId!).catch(() => null))?.malId,
    );
    if (known) e.malId = known;
    else remote.push(e);
  }

  for (let i = 0; i < remote.length; i += BATCH) {
    const chunk = remote.slice(i, i + BATCH);
    let rows: MediaRow[] = [];
    try {
      const d = await anilistGraphql<{
        data?: { Page?: { media?: MediaRow[] } };
      }>(
        QUERY,
        {
          ids: chunk.map((e) => e.anilistId),
        },
        "list-import",
      );
      rows = d?.data?.Page?.media ?? [];
    } catch {
      continue; // AniList unreachable: these stay unmatched.
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const e of chunk) {
      const r = byId.get(e.anilistId!);
      const malId = toPosInt(r?.idMal);
      if (!r || !malId) continue;
      e.malId = malId;
      if (!e.titleEnglish && r.title?.english) e.titleEnglish = r.title.english;
      if (!e.titleRomaji && r.title?.romaji) e.titleRomaji = r.title.romaji;
      if (!e.title) e.title = e.titleEnglish || e.titleRomaji;
      if (!e.coverImage && r.coverImage?.large)
        e.coverImage = r.coverImage.large;
      const ids = { malId, anilistId: r.id };
      await Promise.all([
        setMapping("mal", malId, ids).catch(() => {}),
        setMapping("anilist", r.id, ids).catch(() => {}),
      ]);
    }
  }
  return out;
}

const COVER_QUERY = `query ($ids: [Int]) { Page(perPage: ${BATCH}) { media(idMal_in: $ids, type: ANIME) {
  id idMal title { romaji english } coverImage { large } } } }`;

/**
 * MAL exports (and cache-matched AniList rows) carry no cover image, so imported titles would show
 * a placeholder in the watchlist forever. Fill covers (and the AniList id) with one batched AniList
 * query per 50 MAL ids; failures just leave the entry without a cover.
 */
export async function fillMissingCovers(
  entries: ImportEntry[],
): Promise<ImportEntry[]> {
  const out = entries.map((e) => ({ ...e }));
  const pending = out.filter((e) => e.malId && !e.coverImage);
  for (let i = 0; i < pending.length; i += BATCH) {
    const chunk = pending.slice(i, i + BATCH);
    let rows: MediaRow[] = [];
    try {
      const d = await anilistGraphql<{
        data?: { Page?: { media?: MediaRow[] } };
      }>(COVER_QUERY, { ids: chunk.map((e) => e.malId) }, "list-import");
      rows = d?.data?.Page?.media ?? [];
    } catch {
      continue;
    }
    const byMal = new Map(rows.map((r) => [r.idMal, r]));
    for (const e of chunk) {
      const r = byMal.get(e.malId!);
      if (!r) continue;
      if (r.coverImage?.large) e.coverImage = r.coverImage.large;
      if (!e.anilistId && r.id) e.anilistId = r.id;
      if (!e.titleEnglish && r.title?.english) e.titleEnglish = r.title.english;
      if (!e.titleRomaji && r.title?.romaji) e.titleRomaji = r.title.romaji;
    }
  }
  return out;
}
