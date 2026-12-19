/**
 * Account sync (AniList / MyAnimeList) shared types. Pure: no React / RN / store imports.
 * Remote statuses use the AniList vocabulary as the canonical form; MAL is mapped onto it.
 */
import type { WatchlistStatus } from '@/state/watchlistSlice';

export type SyncProviderId = 'anilist' | 'mal';
export const SYNC_PROVIDERS: SyncProviderId[] = ['anilist', 'mal'];

export type RemoteStatus = 'CURRENT' | 'PLANNING' | 'COMPLETED' | 'DROPPED' | 'PAUSED' | 'REPEATING';

/** A remote list entry normalized to local keys (malId) and ms timestamps. */
export interface RemoteEntry {
  malId: number;
  /** AniList media id (AniList only). */
  mediaId?: number;
  /** AniList MediaList entry id (AniList only; needed for DeleteMediaListEntry). */
  entryId?: number;
  status: RemoteStatus;
  progress: number;
  /** Last remote modification, epoch ms. */
  updatedAt: number;
  title?: string;
  coverImage?: string;
}

/** Local view of one watchlist entry, as the sync engine sees it. */
export interface LocalEntry {
  malId: number;
  anilistId?: number;
  title: string;
  coverImage: string;
  status: WatchlistStatus;
  /** Highest watched episode number (0 = none). */
  progress: number;
  /** Last local modification, epoch ms (sync stamp, else addedAt). */
  updatedAt: number;
}

/** What we last knew about an entry on one provider. */
export interface EntryMeta {
  mediaId?: number;
  entryId?: number;
  remoteStatus?: RemoteStatus;
  remoteProgress?: number;
  remoteUpdatedAt?: number;
}

export type QueueOpKind = 'save' | 'delete';

/** Pending push. Payload (status/progress) is computed from current state at flush time. */
export interface QueueOp {
  malId: number;
  kind: QueueOpKind;
  enqueuedAt: number;
  attempts?: number;
}

export interface ProviderUser {
  id: number;
  name: string;
  avatar?: string;
}

export interface SavePayload {
  malId: number;
  mediaId?: number;
  status: RemoteStatus;
  progress: number;
}

export interface SaveResult {
  mediaId?: number;
  entryId?: number;
  status: RemoteStatus;
  progress: number;
  updatedAt: number;
}
