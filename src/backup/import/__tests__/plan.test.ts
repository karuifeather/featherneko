import { readFileSync } from "fs";
import { join } from "path";
import { applyRestoreToState } from "@/backup/applyAction";
import type { WatchlistItem } from "@/state/watchlistSlice";
import { parseListImport } from "../parse";
import {
  importToRestoreSlices,
  planImport,
  type ImportSourceState,
} from "../plan";
import type { ImportEntry } from "../types";

const NOW = 1_700_000_000_000;
const item = (
  malId: number,
  extra: Partial<WatchlistItem> = {},
): WatchlistItem => ({
  malId,
  title: `Show ${malId}`,
  coverImage: "c.jpg",
  addedAt: 1,
  status: "watching",
  ...extra,
});

const base = (): ImportSourceState => ({
  // dismissed is part of the real slice; SyncSourceState only types items.
  watchlist: {
    items: [
      item(21, { status: "watching" }),
      item(5, { status: "completed", hidden: true }),
    ],
    dismissed: { "9": 1 },
  } as ImportSourceState["watchlist"],
  watchHistory: { byAnime: { "21": [1, 2, 3, 4, 5], "5": [1, 2] } },
  episodeProgress: { byKey: { "21-6": 120 }, durationByKey: { "21-6": 1400 } },
  continueWatching: { entries: [], maxEntries: 20 },
  notifications: { items: [], lastAired: {} },
  settings: { theme: "dark" },
});

function run(state: ImportSourceState, entries: ImportEntry[]) {
  const plan = planImport(state, entries, NOW);
  const next = applyRestoreToState(
    state,
    importToRestoreSlices(state, plan),
  ) as ImportSourceState;
  return { plan, next };
}

describe("planImport", () => {
  it("adds new entries with watched episodes 1..N", () => {
    const { plan, next } = run(base(), [
      {
        malId: 100,
        status: "completed",
        progress: 3,
        title: "New",
        anilistId: 7,
      },
    ]);
    expect(plan.summary).toEqual({
      add: 1,
      update: 0,
      unchanged: 0,
      unmatched: 0,
    });
    expect(next.watchlist!.items![0]).toEqual({
      malId: 100,
      anilistId: 7,
      title: "New",
      coverImage: "",
      addedAt: NOW,
      status: "completed",
    });
    expect(next.watchHistory!.byAnime!["100"]).toEqual([1, 2, 3]);
  });

  it("updates status, extends history, fills anilistId and never shrinks history", () => {
    const { plan, next } = run(base(), [
      { malId: 21, status: "completed", progress: 8, anilistId: 21 },
      { malId: 5, status: "completed", progress: 1 },
    ]);
    expect(plan.summary).toEqual({
      add: 0,
      update: 1,
      unchanged: 1,
      unmatched: 0,
    });
    const op = next.watchlist!.items!.find((i) => i.malId === 21)!;
    expect(op).toMatchObject({
      status: "completed",
      anilistId: 21,
      title: "Show 21",
      coverImage: "c.jpg",
    });
    expect(
      [...next.watchHistory!.byAnime!["21"]].sort((a, b) => a - b),
    ).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(next.watchHistory!.byAnime!["5"]).toEqual([1, 2]);
  });

  it("does not downgrade to plan to watch, keeps hidden flag", () => {
    const { plan, next } = run(base(), [
      { malId: 5, status: "plan", progress: 0 },
    ]);
    expect(plan.summary.unchanged).toBe(1);
    expect(next.watchlist!.items!.find((i) => i.malId === 5)).toMatchObject({
      status: "completed",
      hidden: true,
    });
  });

  it("counts entries without a MAL id as unmatched", () => {
    const { plan } = run(base(), [
      { anilistId: 170000, status: "watching", progress: 1 },
    ]);
    expect(plan.summary).toEqual({
      add: 0,
      update: 0,
      unchanged: 0,
      unmatched: 1,
    });
  });

  it("leaves resume positions, settings and dismissed marks alone", () => {
    const state = base();
    const { next } = run(state, [
      { malId: 100, status: "watching", progress: 2 },
    ]);
    expect(next.episodeProgress).toEqual(state.episodeProgress);
    expect(next.settings).toEqual({ theme: "dark" });
    expect((next.watchlist as { dismissed?: unknown }).dismissed).toEqual({
      "9": 1,
    });
    expect(next.watchlist!.items!).toHaveLength(3);
  });

  it("is idempotent: importing the same file twice changes nothing the second time", () => {
    const text = readFileSync(
      join(__dirname, "fixtures", "animelist_sample.xml"),
      "utf8",
    );
    const res = parseListImport(text);
    if (!res.ok) throw new Error(res.error);
    const first = run(base(), res.entries);
    expect(first.plan.summary).toEqual({
      add: 5,
      update: 1,
      unchanged: 0,
      unmatched: 0,
    });
    const second = run(first.next, res.entries);
    expect(second.plan.summary).toEqual({
      add: 0,
      update: 0,
      unchanged: 6,
      unmatched: 0,
    });
    expect(second.next.watchlist!.items).toEqual(first.next.watchlist!.items);
  });

  it("caps very long backfills", () => {
    const { plan } = run(base(), [
      { malId: 100, status: "watching", progress: 1_000_000 },
    ]);
    expect(plan.changes[0].progressTo).toBe(3000);
  });
});
