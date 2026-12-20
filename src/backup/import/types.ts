/** List import (MyAnimeList XML / AniList JSON exports) shared types. Pure. */
import type { WatchlistStatus } from "@/state/watchlistSlice";

export type ImportSource = "mal" | "anilist";

/** One list entry from an export, normalized to local statuses. */
export interface ImportEntry {
  /** Local key. Missing only for AniList entries without idMal (see resolveMissingMalIds). */
  malId?: number;
  anilistId?: number;
  title?: string;
  titleEnglish?: string;
  titleRomaji?: string;
  coverImage?: string;
  status: WatchlistStatus;
  /** Watched episodes (0 = none). */
  progress: number;
}

export interface ParsedImport {
  source: ImportSource;
  entries: ImportEntry[];
  /** Entries dropped because they were malformed (no id, bad status...). */
  malformed: number;
}

export type ImportParseResult =
  | ({ ok: true } & ParsedImport)
  | { ok: false; error: string };

export const isPosInt = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v > 0;

export const toPosInt = (v: unknown): number | undefined => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return isPosInt(n) ? n : undefined;
};

export const toProgress = (v: unknown): number => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0
    ? Math.floor(n)
    : 0;
};
