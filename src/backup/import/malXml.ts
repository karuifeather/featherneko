/**
 * MyAnimeList list export (animelist_*.xml from myanimelist.net/panel.php?go=export). Pure.
 * Shape: <myanimelist><myinfo>…</myinfo><anime><series_animedb_id/><series_title/>
 * <series_episodes/><my_watched_episodes/><my_status/><my_rewatching/>…</anime>…</myanimelist>
 */
import { DomUtils, parseDocument } from "htmlparser2";
import type { Element } from "domhandler";
import type { WatchlistStatus } from "@/state/watchlistSlice";
import { malToRemoteStatus, toLocalStatus } from "@/sync/status";
import {
  toPosInt,
  toProgress,
  type ImportEntry,
  type ImportParseResult,
} from "./types";

/** Older exports use numeric codes: 1 watching, 2 completed, 3 on hold, 4 dropped, 6 plan to watch. */
const NUMERIC: Record<string, string> = {
  "1": "watching",
  "2": "completed",
  "3": "on_hold",
  "4": "dropped",
  "6": "plan_to_watch",
};
const KNOWN = new Set([
  "watching",
  "completed",
  "on_hold",
  "dropped",
  "plan_to_watch",
]);

/** "Plan to Watch" / "On-Hold" / "6" -> local status; null when unrecognized. */
export function malExportStatus(
  raw: string,
  rewatching = false,
): WatchlistStatus | null {
  const s = raw.trim();
  const norm = NUMERIC[s] ?? s.toLowerCase().replace(/[\s-]+/g, "_");
  if (!KNOWN.has(norm)) return null;
  return toLocalStatus(malToRemoteStatus(norm, rewatching));
}

const text = (el: Element, tag: string): string => {
  const child = el.children.find(
    (c): c is Element => c.type === "tag" && c.name === tag,
  );
  return child ? DomUtils.textContent(child).trim() : "";
};

export function parseMalXml(xml: string): ImportParseResult {
  const doc = parseDocument(xml, { xmlMode: true });
  const root = DomUtils.findOne(
    (e) => e.name === "myanimelist",
    doc.children,
    true,
  );
  if (!root)
    return { ok: false, error: "This is not a MyAnimeList export file." };

  const anime = root.children.filter(
    (c): c is Element => c.type === "tag" && c.name === "anime",
  );
  const hasManga = root.children.some(
    (c) => c.type === "tag" && (c as Element).name === "manga",
  );
  const info = root.children.find(
    (c): c is Element => c.type === "tag" && c.name === "myinfo",
  );
  if (
    !anime.length &&
    (hasManga || (info && text(info, "user_export_type") === "2"))
  ) {
    return {
      ok: false,
      error:
        "This is a manga list. Export your anime list from MyAnimeList instead.",
    };
  }

  const entries: ImportEntry[] = [];
  let malformed = 0;
  for (const a of anime) {
    const malId = toPosInt(text(a, "series_animedb_id"));
    const status = malExportStatus(
      text(a, "my_status"),
      text(a, "my_rewatching") === "1",
    );
    if (!malId || !status) {
      malformed++;
      continue;
    }
    let progress = toProgress(text(a, "my_watched_episodes"));
    // Completed entries sometimes carry 0 watched episodes; trust the series length then.
    if (status === "completed" && !progress)
      progress = toProgress(text(a, "series_episodes"));
    const title = text(a, "series_title");
    entries.push({ malId, status, progress, ...(title ? { title } : {}) });
  }
  return { ok: true, source: "mal", entries, malformed };
}
