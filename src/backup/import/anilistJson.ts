/**
 * AniList list JSON. Pure. Accepts:
 *  - the GraphQL MediaListCollection shape ({data:{MediaListCollection:{lists}}}, or without the
 *    `data` wrapper, or a bare {lists}) where lists[].entries[] carry media.id / media.idMal;
 *  - the account data (GDPR) export, whose `lists` are flat rows with series_id (AniList id only,
 *    no MAL id: those entries are resolved later by resolveMissingMalIds).
 */
import type { WatchlistStatus } from "@/state/watchlistSlice";
import { toLocalStatus } from "@/sync/status";
import type { RemoteStatus } from "@/sync/types";
import {
  toPosInt,
  toProgress,
  type ImportEntry,
  type ImportParseResult,
} from "./types";

const REMOTE: RemoteStatus[] = [
  "CURRENT",
  "PLANNING",
  "COMPLETED",
  "DROPPED",
  "PAUSED",
  "REPEATING",
];

/** AniList status (enum name, or its 0-based index in the data export) -> local; null if unknown. */
export function anilistExportStatus(raw: unknown): WatchlistStatus | null {
  if (typeof raw === "number")
    return REMOTE[raw] ? toLocalStatus(REMOTE[raw]) : null;
  if (typeof raw !== "string") return null;
  const s = raw.trim().toUpperCase() as RemoteStatus;
  if (REMOTE.includes(s)) return toLocalStatus(s);
  if (/^\d+$/.test(raw.trim())) return anilistExportStatus(Number(raw));
  return null;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

function findLists(json: unknown): unknown[] | null {
  if (!isObj(json)) return null;
  const data = isObj(json.data) ? json.data : json;
  const coll = isObj(data.MediaListCollection)
    ? data.MediaListCollection
    : data;
  return Array.isArray(coll.lists) ? coll.lists : null;
}

function fromGraphqlEntry(e: Record<string, unknown>): ImportEntry | null {
  const media = isObj(e.media) ? e.media : {};
  const malId = toPosInt(media.idMal);
  const anilistId = toPosInt(media.id ?? e.mediaId);
  const status = anilistExportStatus(e.status);
  if ((!malId && !anilistId) || !status) return null;
  const entry: ImportEntry = { status, progress: toProgress(e.progress) };
  if (malId) entry.malId = malId;
  if (anilistId) entry.anilistId = anilistId;
  const title = isObj(media.title) ? media.title : {};
  if (typeof title.english === "string" && title.english)
    entry.titleEnglish = title.english;
  if (typeof title.romaji === "string" && title.romaji)
    entry.titleRomaji = title.romaji;
  const t = entry.titleEnglish || entry.titleRomaji;
  if (t) entry.title = t;
  const cover = isObj(media.coverImage) ? media.coverImage : {};
  const img = cover.large ?? cover.extraLarge ?? cover.medium;
  if (typeof img === "string" && img) entry.coverImage = img;
  return entry;
}

function fromDataExportRow(e: Record<string, unknown>): ImportEntry | null {
  const anilistId = toPosInt(e.series_id ?? e.media_id);
  const malId = toPosInt(e.series_id_mal ?? e.idMal);
  const status = anilistExportStatus(e.status);
  if ((!malId && !anilistId) || !status) return null;
  const entry: ImportEntry = { status, progress: toProgress(e.progress) };
  if (malId) entry.malId = malId;
  if (anilistId) entry.anilistId = anilistId;
  return entry;
}

export function parseAniListJson(text: string): ImportParseResult {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "This is not a valid JSON file." };
  }
  const lists = findLists(json);
  if (!lists)
    return { ok: false, error: "This JSON is not an AniList list export." };

  const entries: ImportEntry[] = [];
  const seenEntryIds = new Set<unknown>();
  let malformed = 0;
  const add = (
    raw: unknown,
    build: (e: Record<string, unknown>) => ImportEntry | null,
  ) => {
    if (!isObj(raw)) {
      malformed++;
      return;
    }
    // The same entry can sit in several (custom) lists.
    if (raw.id != null) {
      if (seenEntryIds.has(raw.id)) return;
      seenEntryIds.add(raw.id);
    }
    const isManga =
      (isObj(raw.media) &&
        typeof raw.media.type === "string" &&
        raw.media.type !== "ANIME") ||
      (typeof raw.series_type === "string" &&
        raw.series_type.toUpperCase() !== "ANIME") ||
      // Data export: 0 = anime, 1 = manga.
      (typeof raw.series_type === "number" && raw.series_type !== 0);
    if (isManga) return;
    const e = build(raw);
    if (e) entries.push(e);
    else malformed++;
  };
  for (const list of lists) {
    if (isObj(list) && Array.isArray(list.entries)) {
      for (const e of list.entries) add(e, fromGraphqlEntry);
    } else {
      add(list, fromDataExportRow);
    }
  }
  return { ok: true, source: "anilist", entries: collapse(entries), malformed };
}

/** Same show listed twice (different entry ids): keep the one with more progress. */
function collapse(entries: ImportEntry[]): ImportEntry[] {
  const byKey = new Map<string, ImportEntry>();
  for (const e of entries) {
    const key = e.malId ? `m${e.malId}` : `a${e.anilistId}`;
    const cur = byKey.get(key);
    if (!cur || e.progress > cur.progress)
      byKey.set(key, cur ? { ...cur, ...e } : e);
  }
  return [...byKey.values()];
}
