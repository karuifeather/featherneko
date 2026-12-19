/**
 * Account sync metadata (AniList / MAL). Tokens are NOT stored here (see src/sync/tokenStore).
 * localStamps / tombstones are local facts shared by all providers; meta + queue are per provider.
 */
import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { EntryMeta, ProviderUser, QueueOpKind, SyncProviderId } from '@/sync/types';
import { dequeueOp, enqueueOp, type SyncQueue } from '@/sync/queue';
import { pruneTombstones as pruneT } from '@/sync/merge';

export interface ProviderSyncState {
  connected: boolean;
  user?: ProviderUser;
  lastSyncAt?: number;
  lastError?: string;
  needsReauth?: boolean;
  syncing?: boolean;
  /** Entries on the remote list that had no MAL id at the last pull (AniList only). */
  skipped?: number;
  meta: Record<string, EntryMeta>;
  queue: SyncQueue;
}

export interface SyncState {
  /** malId -> last local watchlist/progress change (ms). */
  localStamps: Record<string, number>;
  /** malId -> removed-from-watchlist time (ms). */
  tombstones: Record<string, number>;
  providers: Record<SyncProviderId, ProviderSyncState>;
}

const emptyProvider = (): ProviderSyncState => ({
  connected: false,
  meta: {},
  queue: {},
});

const initialState: SyncState = {
  localStamps: {},
  tombstones: {},
  providers: { anilist: emptyProvider(), mal: emptyProvider() },
};

type P<T = object> = PayloadAction<{ provider: SyncProviderId } & T>;

function prov(state: SyncState, id: SyncProviderId): ProviderSyncState {
  if (!state.providers) state.providers = { anilist: emptyProvider(), mal: emptyProvider() };
  if (!state.providers[id]) state.providers[id] = emptyProvider();
  return state.providers[id];
}

const syncSlice = createSlice({
  name: 'sync',
  initialState,
  reducers: {
    providerConnected: (state, a: P<{ user: ProviderUser }>) => {
      const prev = state.providers[a.payload.provider];
      // Reconnecting the same account keeps sync history and pending pushes.
      const same = prev?.user?.id === a.payload.user.id;
      state.providers[a.payload.provider] = same
        ? {
            ...prev,
            connected: true,
            user: a.payload.user,
            needsReauth: undefined,
            lastError: undefined,
          }
        : { ...emptyProvider(), connected: true, user: a.payload.user };
    },
    providerDisconnected: (state, a: PayloadAction<SyncProviderId>) => {
      state.providers[a.payload] = emptyProvider();
    },
    syncStarted: (state, a: PayloadAction<SyncProviderId>) => {
      prov(state, a.payload).syncing = true;
    },
    syncSucceeded: (state, a: P<{ meta: Record<string, EntryMeta>; at: number; skipped?: number }>) => {
      const p = prov(state, a.payload.provider);
      p.syncing = false;
      p.lastError = undefined;
      p.needsReauth = undefined;
      p.meta = a.payload.meta;
      p.lastSyncAt = a.payload.at;
      p.skipped = a.payload.skipped;
    },
    syncFailed: (state, a: P<{ error: string; needsReauth?: boolean }>) => {
      const p = prov(state, a.payload.provider);
      p.syncing = false;
      p.lastError = a.payload.error;
      if (a.payload.needsReauth) p.needsReauth = true;
    },
    /** Clears flags that must not survive an app restart. */
    resetTransient: (state) => {
      for (const p of Object.values(state.providers ?? {})) p.syncing = false;
    },
    /** Queue an op for every connected provider. */
    enqueuePush: (state, a: PayloadAction<{ malId: number; kind: QueueOpKind; now: number }>) => {
      for (const p of Object.values(state.providers ?? {})) {
        if (p.connected) p.queue = enqueueOp(p.queue ?? {}, a.payload.malId, a.payload.kind, a.payload.now);
      }
    },
    enqueueFor: (state, a: P<{ malId: number; kind: QueueOpKind; now: number }>) => {
      const p = prov(state, a.payload.provider);
      p.queue = enqueueOp(p.queue ?? {}, a.payload.malId, a.payload.kind, a.payload.now);
    },
    opSucceeded: (state, a: P<{ malId: number; meta?: EntryMeta | null }>) => {
      const p = prov(state, a.payload.provider);
      p.queue = dequeueOp(p.queue ?? {}, a.payload.malId);
      const key = String(a.payload.malId);
      if (a.payload.meta === null) delete p.meta[key];
      else if (a.payload.meta) p.meta[key] = { ...p.meta[key], ...a.payload.meta };
    },
    opFailed: (state, a: P<{ malId: number; drop?: boolean }>) => {
      const p = prov(state, a.payload.provider);
      const key = String(a.payload.malId);
      if (a.payload.drop) p.queue = dequeueOp(p.queue ?? {}, a.payload.malId);
      else if (p.queue?.[key]) p.queue[key].attempts = (p.queue[key].attempts ?? 0) + 1;
    },
    stampLocal: (state, a: PayloadAction<{ malId: number; now: number }>) => {
      state.localStamps[String(a.payload.malId)] = a.payload.now;
    },
    addTombstone: (state, a: PayloadAction<{ malId: number; now: number }>) => {
      state.tombstones[String(a.payload.malId)] = a.payload.now;
    },
    clearTombstones: (state, a: PayloadAction<number[]>) => {
      for (const id of a.payload) delete state.tombstones[String(id)];
    },
    pruneTombstones: (state, a: PayloadAction<number>) => {
      state.tombstones = pruneT(state.tombstones ?? {}, a.payload);
    },
  },
});

export const {
  providerConnected,
  providerDisconnected,
  syncStarted,
  syncSucceeded,
  syncFailed,
  resetTransient,
  enqueuePush,
  enqueueFor,
  opSucceeded,
  opFailed,
  stampLocal,
  addTombstone,
  clearTombstones,
  pruneTombstones,
} = syncSlice.actions;
export default syncSlice.reducer;
