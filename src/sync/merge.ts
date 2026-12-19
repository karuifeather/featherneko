/**
 * Pure two-way merge of the local watchlist with a remote (AniList / MAL) list.
 *
 * Rules per malId:
 * - both sides: newer updatedAt decides the status; progress = max(local, remote).
 * - local only: previously synced and untouched since the last sync => deleted remotely, remove
 *   locally; otherwise push it.
 * - remote only: a local tombstone newer than the remote entry => push a delete; otherwise add it
 *   locally.
 * Hidden (private) local items are never synced and their remote twins are ignored.
 */
import type { WatchlistItem, WatchlistStatus } from '@/state/watchlistSlice';
import type { EntryMeta, LocalEntry, QueueOpKind, RemoteEntry, SavePayload } from './types';
import { toLocalStatus, toRemoteStatus } from './status';

/** Upper bound when back-filling watched episodes from remote progress. */
export const MAX_BACKFILL_EPISODES = 3000;
export const TOMBSTONE_MAX_AGE_MS = 30 * 24 * 3600 * 1000;

export interface SyncSourceState {
  watchlist?: { items?: WatchlistItem[] };
  watchHistory?: { byAnime?: Record<string, number[]> };
}

export function maxWatched(eps: number[] | undefined): number {
  if (!eps?.length) return 0;
  let m = 0;
  for (const e of eps) if (Number.isFinite(e) && e > m) m = e;
  return Math.floor(m);
}

/** Build the engine's local view. Hidden items are excluded (never synced). */
export function buildLocalEntries(state: SyncSourceState, localStamps: Record<string, number> = {}): LocalEntry[] {
  const hist = state.watchHistory?.byAnime ?? {};
  return (state.watchlist?.items ?? [])
    .filter((i) => !i.hidden)
    .map((i) => ({
      malId: i.malId,
      anilistId: i.anilistId,
      title: i.title,
      coverImage: i.coverImage,
      status: i.status ?? 'plan',
      progress: maxWatched(hist[String(i.malId)]),
      updatedAt: Math.max(localStamps[String(i.malId)] ?? 0, i.addedAt ?? 0),
    }));
}

export function hiddenMalIds(state: SyncSourceState): Set<number> {
  return new Set((state.watchlist?.items ?? []).filter((i) => i.hidden).map((i) => i.malId));
}

export interface LocalChange {
  malId: number;
  /** New item to add (remote-only entry). */
  add?: WatchlistItem;
  status?: WatchlistStatus;
  /** Mark episodes 1..progressTo watched. */
  progressTo?: number;
  anilistId?: number;
}

export interface MergeInput {
  local: LocalEntry[];
  remote: RemoteEntry[];
  meta: Record<string, EntryMeta>;
  tombstones: Record<string, number>;
  lastSyncAt?: number;
  /** malIds to ignore entirely (hidden locally). */
  ignore?: Set<number>;
  now: number;
}

export interface MergePlan {
  localChanges: LocalChange[];
  localRemovals: number[];
  pushes: { malId: number; kind: QueueOpKind }[];
  meta: Record<string, EntryMeta>;
  resolvedTombstones: number[];
}

function metaFromRemote(r: RemoteEntry): EntryMeta {
  const m: EntryMeta = {
    remoteStatus: r.status,
    remoteProgress: r.progress,
    remoteUpdatedAt: r.updatedAt,
  };
  if (r.mediaId) m.mediaId = r.mediaId;
  if (r.entryId) m.entryId = r.entryId;
  return m;
}

export function mergeLists(input: MergeInput): MergePlan {
  const { local, remote, meta, tombstones, now } = input;
  const ignore = input.ignore ?? new Set<number>();
  const lastSyncAt = input.lastSyncAt ?? 0;
  const plan: MergePlan = {
    localChanges: [],
    localRemovals: [],
    pushes: [],
    meta: {},
    resolvedTombstones: [],
  };

  const remoteById = new Map<number, RemoteEntry>();
  for (const r of remote) {
    if (!r.malId || ignore.has(r.malId)) continue;
    const cur = remoteById.get(r.malId);
    if (!cur || r.updatedAt > cur.updatedAt) remoteById.set(r.malId, r);
  }
  const localById = new Map<number, LocalEntry>();
  for (const l of local) if (!ignore.has(l.malId)) localById.set(l.malId, l);

  // Keep meta of ignored entries untouched.
  for (const [k, m] of Object.entries(meta)) if (ignore.has(Number(k))) plan.meta[k] = m;

  for (const [malId, l] of localById) {
    const key = String(malId);
    const r = remoteById.get(malId);
    if (!r) {
      const prev = meta[key];
      const wasSynced = prev?.remoteUpdatedAt != null;
      if (wasSynced && l.updatedAt <= lastSyncAt) {
        plan.localRemovals.push(malId);
      } else {
        plan.pushes.push({ malId, kind: 'save' });
        // Keep only the media id (still valid); the remote entry is gone.
        if (prev?.mediaId || l.anilistId) plan.meta[key] = { mediaId: prev?.mediaId ?? l.anilistId };
      }
      continue;
    }
    plan.meta[key] = metaFromRemote(r);
    const change: LocalChange = { malId };
    let push = false;
    if (r.updatedAt > l.updatedAt) {
      const s = toLocalStatus(r.status);
      if (s !== l.status) change.status = s;
    } else if (toRemoteStatus(l.status, r.status) !== r.status) {
      push = true;
    }
    if (r.progress > l.progress) change.progressTo = Math.min(r.progress, MAX_BACKFILL_EPISODES);
    else if (l.progress > r.progress) push = true;
    if (r.mediaId && !l.anilistId) change.anilistId = r.mediaId;
    if (change.status || change.progressTo || change.anilistId) plan.localChanges.push(change);
    if (push) plan.pushes.push({ malId, kind: 'save' });
  }

  for (const [malId, r] of remoteById) {
    if (localById.has(malId)) continue;
    const key = String(malId);
    const t = tombstones[key];
    plan.meta[key] = metaFromRemote(r);
    if (t && t >= r.updatedAt) {
      plan.pushes.push({ malId, kind: 'delete' });
      continue;
    }
    if (t) plan.resolvedTombstones.push(malId);
    const add: WatchlistItem = {
      malId,
      title: r.title || `#${malId}`,
      coverImage: r.coverImage ?? '',
      addedAt: now,
      status: toLocalStatus(r.status),
    };
    if (r.mediaId) add.anilistId = r.mediaId;
    plan.localChanges.push({
      malId,
      add,
      progressTo: r.progress > 0 ? Math.min(r.progress, MAX_BACKFILL_EPISODES) : undefined,
    });
  }

  // Tombstones whose remote entry is already gone are done.
  for (const k of Object.keys(tombstones)) {
    const id = Number(k);
    if (!remoteById.has(id) && !ignore.has(id)) plan.resolvedTombstones.push(id);
  }
  return plan;
}

/** Pure: apply a merge plan to the watchlist items + watch history. */
export function applyPlanToSlices(
  state: SyncSourceState,
  plan: Pick<MergePlan, 'localChanges' | 'localRemovals'>
): { items: WatchlistItem[]; byAnime: Record<string, number[]> } {
  const removals = new Set(plan.localRemovals);
  let items = (state.watchlist?.items ?? []).filter((i) => !removals.has(i.malId));
  const byAnime: Record<string, number[]> = {
    ...(state.watchHistory?.byAnime ?? {}),
  };
  const added: WatchlistItem[] = [];
  for (const c of plan.localChanges) {
    if (c.add) {
      if (!items.some((i) => i.malId === c.malId) && !added.some((i) => i.malId === c.malId)) {
        added.push(c.add);
      }
    } else if (c.status || c.anilistId) {
      items = items.map((i) =>
        i.malId === c.malId
          ? {
              ...i,
              ...(c.status ? { status: c.status } : {}),
              ...(c.anilistId ? { anilistId: c.anilistId } : {}),
            }
          : i
      );
    }
    if (c.progressTo && c.progressTo > 0) {
      const key = String(c.malId);
      const have = new Set(byAnime[key] ?? []);
      const next = [...(byAnime[key] ?? [])];
      for (let e = 1; e <= c.progressTo; e++) if (!have.has(e)) next.push(e);
      byAnime[key] = next;
    }
  }
  return { items: [...added, ...items], byAnime };
}

/** Payload for a save push, from the current local entry and what we know of the remote. */
export function buildSavePayload(local: LocalEntry, meta: EntryMeta | undefined): SavePayload {
  return {
    malId: local.malId,
    mediaId: meta?.mediaId ?? local.anilistId,
    status: toRemoteStatus(local.status, meta?.remoteStatus),
    // Never regress remote progress we already know about.
    progress: Math.max(local.progress, meta?.remoteProgress ?? 0),
  };
}

export function pruneTombstones(t: Record<string, number>, now: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(t)) if (now - v < TOMBSTONE_MAX_AGE_MS) out[k] = v;
  return out;
}
