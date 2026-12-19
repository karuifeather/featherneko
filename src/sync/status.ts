/** Status mapping between local watchlist statuses and remote (AniList-canonical / MAL) ones. Pure. */
import type { WatchlistStatus } from '@/state/watchlistSlice';
import type { RemoteStatus } from './types';

const REMOTE_TO_LOCAL: Record<RemoteStatus, WatchlistStatus> = {
  CURRENT: 'watching',
  REPEATING: 'watching',
  PAUSED: 'on_hold',
  PLANNING: 'plan',
  COMPLETED: 'completed',
  DROPPED: 'dropped',
};

const LOCAL_TO_REMOTE: Record<WatchlistStatus, RemoteStatus> = {
  watching: 'CURRENT',
  plan: 'PLANNING',
  on_hold: 'PAUSED',
  completed: 'COMPLETED',
  dropped: 'DROPPED',
};

export function toLocalStatus(remote: RemoteStatus): WatchlistStatus {
  return REMOTE_TO_LOCAL[remote] ?? 'plan';
}

/**
 * Local -> remote. Lossy local statuses must not clobber richer remote ones: if the local status is
 * what the current remote status already maps to (e.g. remote REPEATING, local watching),
 * keep the remote status.
 */
export function toRemoteStatus(local: WatchlistStatus, currentRemote?: RemoteStatus): RemoteStatus {
  if (currentRemote && toLocalStatus(currentRemote) === local) return currentRemote;
  return LOCAL_TO_REMOTE[local] ?? 'PLANNING';
}

// ---- MAL ----

export type MalStatus = 'watching' | 'completed' | 'on_hold' | 'dropped' | 'plan_to_watch';

export function malToRemoteStatus(status: string, isRewatching?: boolean): RemoteStatus {
  switch (status) {
    case 'watching':
      return isRewatching ? 'REPEATING' : 'CURRENT';
    case 'completed':
      return isRewatching ? 'REPEATING' : 'COMPLETED';
    case 'on_hold':
      return 'PAUSED';
    case 'dropped':
      return 'DROPPED';
    default:
      return 'PLANNING';
  }
}

export function remoteToMalStatus(status: RemoteStatus): {
  status: MalStatus;
  isRewatching: boolean;
} {
  switch (status) {
    case 'CURRENT':
      return { status: 'watching', isRewatching: false };
    case 'REPEATING':
      return { status: 'watching', isRewatching: true };
    case 'PAUSED':
      return { status: 'on_hold', isRewatching: false };
    case 'COMPLETED':
      return { status: 'completed', isRewatching: false };
    case 'DROPPED':
      return { status: 'dropped', isRewatching: false };
    default:
      return { status: 'plan_to_watch', isRewatching: false };
  }
}

/** AniList timestamps are unix seconds; normalize to ms. Already-ms values pass through. */
export function anilistTimeToMs(t: number | null | undefined): number {
  if (typeof t !== 'number' || !Number.isFinite(t) || t <= 0) return 0;
  return t < 1e12 ? t * 1000 : t;
}

/** MAL timestamps are ISO strings. */
export function isoToMs(t: string | null | undefined): number {
  if (!t) return 0;
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : 0;
}
