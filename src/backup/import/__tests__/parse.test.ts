import { readFileSync } from "fs";
import { join } from "path";
import { parseListImport, GZIP_ERROR, looksGzipped } from "../parse";
import { malExportStatus } from "../malXml";
import { anilistExportStatus } from "../anilistJson";
import type { ImportEntry } from "../types";

const fixture = (name: string) =>
  readFileSync(join(__dirname, "fixtures", name), "utf8");
const byMal = (entries: ImportEntry[]) =>
  new Map(entries.map((e) => [e.malId ?? -(e.anilistId ?? 0), e]));

describe("MAL status mapping", () => {
  it.each([
    ["Watching", false, "watching"],
    ["Completed", false, "completed"],
    ["Completed", true, "watching"],
    ["On-Hold", false, "on_hold"],
    ["Dropped", false, "dropped"],
    ["Plan to Watch", false, "plan"],
    ["1", false, "watching"],
    ["2", false, "completed"],
    ["3", false, "on_hold"],
    ["4", false, "dropped"],
    ["6", false, "plan"],
  ])("%s (rewatching=%s) -> %s", (raw, rw, want) => {
    expect(malExportStatus(raw, rw)).toBe(want);
  });
  it("rejects unknown statuses", () => {
    expect(malExportStatus("Sleeping")).toBeNull();
    expect(malExportStatus("5")).toBeNull();
    expect(malExportStatus("")).toBeNull();
  });
});

describe("AniList status mapping", () => {
  it.each([
    ["CURRENT", "watching"],
    ["REPEATING", "watching"],
    ["PAUSED", "on_hold"],
    ["PLANNING", "plan"],
    ["COMPLETED", "completed"],
    ["DROPPED", "dropped"],
    ["current", "watching"],
    [0, "watching"],
    [1, "plan"],
    [2, "completed"],
    [3, "dropped"],
    [4, "on_hold"],
    [5, "watching"],
  ])("%s -> %s", (raw, want) => {
    expect(anilistExportStatus(raw)).toBe(want);
  });
  it("rejects unknown statuses", () => {
    expect(anilistExportStatus("WHATEVER")).toBeNull();
    expect(anilistExportStatus(9)).toBeNull();
    expect(anilistExportStatus(null)).toBeNull();
  });
});

describe("MyAnimeList XML export", () => {
  const res = parseListImport(
    fixture("animelist_sample.xml"),
    "animelist_1_-_123.xml",
  );
  it("parses entries and counts malformed rows", () => {
    if (!res.ok) throw new Error(res.error);
    expect(res.source).toBe("mal");
    expect(res.entries).toHaveLength(6);
    expect(res.malformed).toBe(2);
    const m = byMal(res.entries);
    expect(m.get(5114)).toEqual({
      malId: 5114,
      title: "Fullmetal Alchemist: Brotherhood",
      status: "completed",
      progress: 64,
    });
    expect(m.get(21)).toMatchObject({
      status: "watching",
      progress: 12,
      title: "One Piece",
    });
    expect(m.get(1535)).toMatchObject({
      status: "on_hold",
      progress: 5,
      title: "Death Note & Friends",
    });
    expect(m.get(30276)).toMatchObject({ status: "dropped", progress: 2 });
    expect(m.get(16498)).toMatchObject({ status: "plan", progress: 0 });
  });
  it("uses series length for completed entries with 0 watched", () => {
    if (!res.ok) throw new Error(res.error);
    expect(byMal(res.entries).get(9253)).toMatchObject({
      status: "completed",
      progress: 24,
    });
  });
  it("rejects a manga export", () => {
    const xml =
      "<myanimelist><myinfo><user_export_type>2</user_export_type></myinfo><manga><manga_mangadb_id>1</manga_mangadb_id></manga></myanimelist>";
    const r = parseListImport(xml);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/manga/i);
  });
  it("rejects XML that is not a MAL export", () => {
    const r = parseListImport('<?xml version="1.0"?><rss><channel/></rss>');
    expect(r).toEqual({
      ok: false,
      error: "This is not a MyAnimeList export file.",
    });
  });
  it("handles an empty list and truncated XML without throwing", () => {
    const empty = parseListImport("<myanimelist><myinfo/></myanimelist>");
    expect(empty).toMatchObject({ ok: true, entries: [], malformed: 0 });
    const cut = parseListImport(
      "<myanimelist><anime><series_animedb_id>21</series_animedb_id><my_status>Watching",
    );
    expect(cut.ok).toBe(true);
    if (cut.ok)
      expect(cut.entries).toEqual([
        { malId: 21, status: "watching", progress: 0 },
      ]);
  });
});

describe("AniList JSON", () => {
  it("parses the MediaListCollection shape", () => {
    const res = parseListImport(
      fixture("anilist_collection.json"),
      "list.json",
    );
    if (!res.ok) throw new Error(res.error);
    expect(res.source).toBe("anilist");
    const m = byMal(res.entries);
    // 7 anime (one AniList-only), duplicate 1003 dropped, manga ignored.
    expect(res.entries).toHaveLength(7);
    expect(res.malformed).toBe(2); // unknown status + non-object
    expect(m.get(21)).toEqual({
      malId: 21,
      anilistId: 21,
      status: "watching",
      progress: 3,
      title: "One Piece",
      titleEnglish: "One Piece",
      titleRomaji: "ONE PIECE",
      coverImage: "https://img/op.jpg",
    });
    expect(m.get(5114)).toMatchObject({
      status: "watching",
      progress: 10,
      title: "Hagane no Renkinjutsushi",
    });
    expect(m.get(1535)).toMatchObject({ status: "on_hold" });
    expect(m.get(30276)).toMatchObject({ status: "dropped" });
    expect(m.get(16498)).toMatchObject({ status: "plan" });
    expect(m.get(2904)).toBeUndefined();
    const alOnly = res.entries.find((e) => !e.malId);
    expect(alOnly).toMatchObject({
      anilistId: 170000,
      status: "completed",
      progress: 12,
    });
  });
  it("accepts the collection without the data wrapper", () => {
    const json = JSON.stringify({
      MediaListCollection: {
        lists: [
          {
            entries: [
              { status: "CURRENT", progress: 2, media: { id: 1, idMal: 1 } },
            ],
          },
        ],
      },
    });
    const res = parseListImport(json);
    expect(res).toMatchObject({
      ok: true,
      entries: [{ malId: 1, anilistId: 1, status: "watching", progress: 2 }],
    });
  });
  it("keeps the higher progress for the same show in two entries", () => {
    const json = JSON.stringify({
      lists: [
        {
          entries: [
            {
              id: 1,
              status: "CURRENT",
              progress: 2,
              media: { id: 1, idMal: 1 },
            },
          ],
        },
        {
          entries: [
            {
              id: 2,
              status: "COMPLETED",
              progress: 12,
              media: { id: 1, idMal: 1 },
            },
          ],
        },
      ],
    });
    const res = parseListImport(json);
    expect(res).toMatchObject({
      ok: true,
      entries: [{ malId: 1, status: "completed", progress: 12 }],
    });
  });
  it("parses the account data export (AniList ids only)", () => {
    const res = parseListImport(fixture("anilist_data_export.json"));
    if (!res.ok) throw new Error(res.error);
    expect(res.entries).toHaveLength(6);
    expect(res.malformed).toBe(1);
    expect(res.entries.every((e) => !e.malId && e.anilistId)).toBe(true);
    const s = Object.fromEntries(
      res.entries.map((e) => [e.anilistId, [e.status, e.progress]]),
    );
    expect(s).toEqual({
      21: ["watching", 7],
      9253: ["completed", 24],
      16498: ["plan", 0],
      1535: ["on_hold", 2],
      30276: ["dropped", 1],
      5114: ["watching", 3],
    });
  });
  it("rejects JSON that is not a list export", () => {
    expect(parseListImport('{"app":"featherneko"}')).toEqual({
      ok: false,
      error: "This JSON is not an AniList list export.",
    });
    expect(parseListImport('{"lists": ')).toEqual({
      ok: false,
      error: "This is not a valid JSON file.",
    });
  });
});

describe("format detection", () => {
  it("asks to unzip gzip files", () => {
    expect(parseListImport("", "animelist_123.xml.gz")).toEqual({
      ok: false,
      error: GZIP_ERROR,
    });
    expect(parseListImport("\u001f\u008b\u0008\u0000junk")).toEqual({
      ok: false,
      error: GZIP_ERROR,
    });
    expect(looksGzipped("\u001f\ufffd\u0008")).toBe(true);
    expect(looksGzipped("<myanimelist/>", "a.xml")).toBe(false);
  });
  it("rejects empty and unknown files", () => {
    expect(parseListImport("   ")).toEqual({
      ok: false,
      error: "The file is empty.",
    });
    expect(parseListImport("hello").ok).toBe(false);
  });
  it("strips a BOM", () => {
    expect(parseListImport("\uFEFF<myanimelist></myanimelist>").ok).toBe(true);
  });
});
