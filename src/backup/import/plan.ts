/**
 * Pure: merge imported list entries into the local watchlist + watch history. Never removes
 * anything. Watched episode counts become episodes 1..N in watchHistory (episodeProgress holds
 * resume positions in seconds and is left alone).
 */
import type { RestoreSlices } from "@/backup/merge";
import type { WatchlistItem } from "@/state/watchlistSlice";
import {
  applyPlanToSlices,
  MAX_BACKFILL_EPISODES,
  maxWatched,
  type LocalChange,
  type SyncSourceState,
} from "@/sync/merge";
import type { ImportEntry } from "./types";

export interface ImportSummary {
  add: number;
  update: number;
  /** Already in the library with the same (or newer) status and progress. */
  unchanged: number;
  /** No MAL id (AniList-only entries that could not be matched). */
  unmatched: number;
}

export interface ImportPlan {
  summary: ImportSummary;
  changes: LocalChange[];
}

export type ImportSourceState = SyncSourceState & Record<string, unknown>;

/** Collapse duplicates by malId (keep the higher progress). */
function byMalId(entries: ImportEntry[]): Map<number, ImportEntry> {
  const out = new Map<number, ImportEntry>();
  for (const e of entries) {
    if (!e.malId) continue;
    const cur = out.get(e.malId);
    if (!cur || e.progress > cur.progress)
      out.set(e.malId, cur ? { ...cur, ...e } : e);
  }
  return out;
}

export function planImport(
  state: SyncSourceState,
  entries: ImportEntry[],
  now: number,
): ImportPlan {
  const items = new Map(
    (state.watchlist?.items ?? []).map((i) => [i.malId, i]),
  );
  const hist = state.watchHistory?.byAnime ?? {};
  const summary: ImportSummary = {
    add: 0,
    update: 0,
    unchanged: 0,
    unmatched: 0,
  };
  const changes: LocalChange[] = [];
  summary.unmatched = entries.filter((e) => !e.malId).length;

  for (const [malId, e] of byMalId(entries)) {
    const progress = Math.min(e.progress, MAX_BACKFILL_EPISODES);
    const local = items.get(malId);
    if (!local) {
      const add: WatchlistItem = {
        malId,
        title: e.title || e.titleEnglish || e.titleRomaji || `#${malId}`,
        coverImage: e.coverImage ?? "",
        addedAt: now,
        status: e.status,
      };
      if (e.anilistId) add.anilistId = e.anilistId;
      if (e.titleEnglish) add.titleEnglish = e.titleEnglish;
      if (e.titleRomaji) add.titleRomaji = e.titleRomaji;
      changes.push({
        malId,
        add,
        progressTo: progress > 0 ? progress : undefined,
      });
      summary.add++;
      continue;
    }
    const change: LocalChange = { malId };
    const localStatus = local.status ?? "plan";
    // "Plan to watch" in an old export must not undo progress made in the app.
    if (e.status !== localStatus && e.status !== "plan")
      change.status = e.status;
    if (progress > maxWatched(hist[String(malId)]))
      change.progressTo = progress;
    if (e.anilistId && !local.anilistId) change.anilistId = e.anilistId;
    if (change.status || change.progressTo || change.anilistId) {
      changes.push(change);
      summary.update++;
    } else {
      summary.unchanged++;
    }
  }
  return { summary, changes };
}

/** Slices for applyBackup: only watchlist + history change (same path as account sync). */
export function importToRestoreSlices(
  state: ImportSourceState,
  plan: ImportPlan,
): RestoreSlices {
  const { items, byAnime } = applyPlanToSlices(state, {
    localChanges: plan.changes,
    localRemovals: [],
  });
  const keep = (k: string) => (state[k] ?? {}) as never;
  return {
    watchlist: { items },
    watchHistory: { byAnime },
    episodeProgress: keep("episodeProgress"),
    continueWatching: keep("continueWatching"),
    notifications: keep("notifications"),
    settings: {},
  };
}
