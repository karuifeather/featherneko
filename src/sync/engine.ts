/**
 * Sync orchestration (impure): pull -> merge -> apply locally -> push queue, with token refresh,
 * per-provider single-flight, debounced flushes and backoff for offline/transient failures.
 * The redux store is bound by the listener middleware (no store.ts import => no cycle).
 */
import type { UnknownAction } from '@reduxjs/toolkit';
import { applyBackup } from '@/backup/applyAction';
import type { RestoreSlices } from '@/backup/merge';
import {
  enqueueFor,
  opFailed,
  opSucceeded,
  providerConnected,
  providerDisconnected,
  syncFailed,
  syncStarted,
  syncSucceeded,
  clearTombstones,
  pruneTombstones,
  type SyncState,
} from '@/state/syncSlice';
import {
  applyPlanToSlices,
  buildLocalEntries,
  buildSavePayload,
  hiddenMalIds,
  mergeLists,
  type SyncSourceState,
} from './merge';
import { backoffMs, MAX_ATTEMPTS, orderedOps } from './queue';
import { PROVIDERS, type ProviderCtx } from './providers';
import { clearToken, loadToken, saveToken, type StoredToken } from './tokenStore';
import { signIn } from './auth';
import { SyncHttpError } from './http';
import { SYNC_PROVIDERS, type SyncProviderId } from './types';
import { PROVIDER_LABEL } from './config';

type RootLike = SyncSourceState & { sync?: SyncState } & Record<string, unknown>;
export interface SyncStoreApi {
  getState: () => unknown;
  dispatch: (a: UnknownAction) => unknown;
}

let api: SyncStoreApi | null = null;
export function bindSyncStore(a: SyncStoreApi) {
  api = a;
}
const st = () => (api?.getState() ?? {}) as RootLike;
const dispatch = (a: UnknownAction) => api?.dispatch(a);
const syncState = (p: SyncProviderId) => st().sync?.providers?.[p];

/** Auto-pull when the last sync is older than this. */
export const AUTO_SYNC_INTERVAL_MS = 6 * 3600 * 1000;
const FLUSH_DEBOUNCE_MS = 2000;
const REFRESH_MARGIN_MS = 24 * 3600 * 1000;

function errMsg(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

async function getCtx(p: SyncProviderId): Promise<ProviderCtx | null> {
  let t: StoredToken | null = await loadToken(p);
  if (!t) {
    dispatch(
      syncFailed({
        provider: p,
        error: 'Signed out. Reconnect to resume sync.',
        needsReauth: true,
      })
    );
    return null;
  }
  const provider = PROVIDERS[p];
  const exp = t.expiresAt;
  if (exp && exp - Date.now() < REFRESH_MARGIN_MS) {
    if (provider.refresh && t.refreshToken) {
      try {
        t = await provider.refresh(t);
        await saveToken(p, t);
      } catch (e) {
        const auth = e instanceof SyncHttpError && e.isAuth;
        if (auth || exp < Date.now()) {
          dispatch(
            syncFailed({
              provider: p,
              error: 'Session expired. Reconnect to resume sync.',
              needsReauth: true,
            })
          );
          return null;
        }
      }
    } else if (exp < Date.now()) {
      dispatch(
        syncFailed({
          provider: p,
          error: 'Session expired. Reconnect to resume sync.',
          needsReauth: true,
        })
      );
      return null;
    }
  }
  return { token: t.accessToken, userId: syncState(p)?.user?.id };
}

function handleError(p: SyncProviderId, e: unknown) {
  const auth = e instanceof SyncHttpError && e.isAuth;
  dispatch(
    syncFailed({
      provider: p,
      error: auth ? 'Session expired. Reconnect to resume sync.' : errMsg(e),
      needsReauth: auth || undefined,
    })
  );
}

// ---------- connect / disconnect ----------

export async function connectProvider(
  p: SyncProviderId
): Promise<{ ok: boolean; error?: string; cancelled?: boolean }> {
  const res = await signIn(p);
  if (!res.ok) return res;
  try {
    await saveToken(p, res.token);
    const user = await PROVIDERS[p].fetchViewer({
      token: res.token.accessToken,
    });
    dispatch(providerConnected({ provider: p, user }));
  } catch (e) {
    await clearToken(p);
    return {
      ok: false,
      error: `Could not load your ${PROVIDER_LABEL[p]} profile: ${errMsg(e)}`,
    };
  }
  void runSync(p);
  return { ok: true };
}

export async function disconnectProvider(p: SyncProviderId): Promise<void> {
  await clearToken(p);
  dispatch(providerDisconnected(p));
}

// ---------- pull + merge ----------

const inflightSync: Partial<Record<SyncProviderId, Promise<void>>> = {};

export function runSync(p: SyncProviderId): Promise<void> {
  if (!inflightSync[p]) {
    inflightSync[p] = doSync(p).finally(() => {
      delete inflightSync[p];
    });
  }
  return inflightSync[p]!;
}

async function doSync(p: SyncProviderId): Promise<void> {
  if (!api || !syncState(p)?.connected) return;
  dispatch(syncStarted(p));
  try {
    const ctx = await getCtx(p);
    if (!ctx) return;
    const { entries, skipped } = await PROVIDERS[p].fetchList(ctx);
    const now = Date.now();
    dispatch(pruneTombstones(now));
    const s = st();
    const ps = syncState(p)!;
    const plan = mergeLists({
      local: buildLocalEntries(s, s.sync?.localStamps),
      remote: entries,
      meta: ps.meta ?? {},
      tombstones: s.sync?.tombstones ?? {},
      lastSyncAt: ps.lastSyncAt,
      ignore: hiddenMalIds(s),
      now,
    });
    if (plan.localChanges.length || plan.localRemovals.length) applyLocal(plan);
    if (plan.resolvedTombstones.length) dispatch(clearTombstones(plan.resolvedTombstones));
    for (const op of plan.pushes) dispatch(enqueueFor({ provider: p, malId: op.malId, kind: op.kind, now }));
    dispatch(syncSucceeded({ provider: p, meta: plan.meta, at: now, skipped }));
  } catch (e) {
    handleError(p, e);
    return;
  }
  await flushQueue(p);
}

/** One atomic local update via the backup apply path (the listener ignores it => no echo pushes). */
function applyLocal(plan: Parameters<typeof applyPlanToSlices>[1]) {
  const s = st();
  const { items, byAnime } = applyPlanToSlices(s, plan);
  const keep = (k: string) => (s[k] ?? {}) as never;
  const slices: RestoreSlices = {
    watchlist: { items },
    watchHistory: { byAnime },
    episodeProgress: keep('episodeProgress'),
    continueWatching: keep('continueWatching'),
    notifications: keep('notifications'),
    settings: {},
  };
  dispatch(applyBackup(slices) as unknown as UnknownAction);
}

// ---------- push queue ----------

const inflightFlush: Partial<Record<SyncProviderId, Promise<void>>> = {};
const flushTimers: Partial<Record<SyncProviderId, ReturnType<typeof setTimeout>>> = {};

export function scheduleFlush(p: SyncProviderId, delay = FLUSH_DEBOUNCE_MS) {
  if (flushTimers[p]) clearTimeout(flushTimers[p]);
  flushTimers[p] = setTimeout(() => {
    delete flushTimers[p];
    void flushQueue(p);
  }, delay);
}

export function flushQueue(p: SyncProviderId): Promise<void> {
  if (!inflightFlush[p]) {
    inflightFlush[p] = doFlush(p).finally(() => {
      delete inflightFlush[p];
    });
  }
  return inflightFlush[p]!;
}

async function doFlush(p: SyncProviderId): Promise<void> {
  const ps = syncState(p);
  if (!api || !ps?.connected || ps.needsReauth || !Object.keys(ps.queue ?? {}).length) return;
  const ctx = await getCtx(p);
  if (!ctx) return;
  const provider = PROVIDERS[p];
  for (const op of orderedOps(syncState(p)?.queue ?? {})) {
    const s = st();
    const meta = syncState(p)?.meta?.[String(op.malId)];
    try {
      if (op.kind === 'save') {
        const local = buildLocalEntries(s, s.sync?.localStamps).find((e) => e.malId === op.malId);
        if (!local) {
          // Removed or hidden since it was queued: nothing to save.
          dispatch(opSucceeded({ provider: p, malId: op.malId }));
          continue;
        }
        const r = await provider.save(ctx, buildSavePayload(local, meta));
        dispatch(
          opSucceeded({
            provider: p,
            malId: op.malId,
            meta: {
              ...(r.mediaId ? { mediaId: r.mediaId } : {}),
              ...(r.entryId ? { entryId: r.entryId } : {}),
              remoteStatus: r.status,
              remoteProgress: r.progress,
              remoteUpdatedAt: r.updatedAt,
            },
          })
        );
      } else {
        await provider.remove(ctx, {
          malId: op.malId,
          mediaId: meta?.mediaId,
          entryId: meta?.entryId,
        });
        dispatch(opSucceeded({ provider: p, malId: op.malId, meta: null }));
      }
    } catch (e) {
      if (e instanceof SyncHttpError && e.isAuth) {
        handleError(p, e);
        return;
      }
      const transient = !(e instanceof SyncHttpError) || e.isTransient;
      const attempts = (op.attempts ?? 0) + 1;
      dispatch(
        opFailed({
          provider: p,
          malId: op.malId,
          drop: !transient || attempts >= MAX_ATTEMPTS,
        })
      );
      if (transient) {
        // Offline / rate limited: stop and retry the whole queue later.
        const wait = e instanceof SyncHttpError && e.retryAfterMs ? e.retryAfterMs : backoffMs(attempts);
        scheduleFlush(p, wait);
        return;
      }
    }
  }
}

/** On launch / foreground: pull if stale, otherwise just drain pending pushes. */
export function maybeAutoSync(now = Date.now()) {
  for (const p of SYNC_PROVIDERS) {
    const ps = syncState(p);
    if (!ps?.connected || ps.needsReauth) continue;
    if (!ps.lastSyncAt || now - ps.lastSyncAt > AUTO_SYNC_INTERVAL_MS) void runSync(p);
    else if (Object.keys(ps.queue ?? {}).length) void flushQueue(p);
  }
}

export function scheduleFlushAll() {
  for (const p of SYNC_PROVIDERS) if (syncState(p)?.connected) scheduleFlush(p);
}
