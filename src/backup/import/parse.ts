/** Detect the export format of a picked file and parse it. Pure. */
import { parseAniListJson } from "./anilistJson";
import { parseMalXml } from "./malXml";
import type { ImportParseResult } from "./types";

export const GZIP_ERROR =
  "This file is compressed (.gz). Unzip it first, then choose the .xml file inside.";

/** Gzip magic bytes 1f 8b; read as text the second byte may decode to U+FFFD. */
export function looksGzipped(text: string, fileName?: string): boolean {
  if (fileName && /\.gz$/i.test(fileName)) return true;
  return (
    text.charCodeAt(0) === 0x1f &&
    (text.charCodeAt(1) === 0x8b || text.charCodeAt(1) === 0xfffd)
  );
}

export function parseListImport(
  text: string,
  fileName?: string,
): ImportParseResult {
  if (looksGzipped(text, fileName)) return { ok: false, error: GZIP_ERROR };
  const body = text.replace(/^\uFEFF/, "").trimStart();
  if (!body) return { ok: false, error: "The file is empty." };
  if (body.startsWith("<")) return parseMalXml(body);
  if (body.startsWith("{") || body.startsWith("["))
    return parseAniListJson(body);
  return {
    ok: false,
    error:
      "Unrecognized file. Choose a MyAnimeList .xml export or an AniList .json export.",
  };
}
