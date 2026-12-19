/** Offline push queue (one pending op per malId, coalesced) + retry backoff. Pure. */
import type { QueueOp, QueueOpKind } from './types';

export type SyncQueue = Record<string, QueueOp>;

/** Latest intent wins: save after delete re-adds, delete after save removes. */
export function enqueueOp(queue: SyncQueue, malId: number, kind: QueueOpKind, now: number): SyncQueue {
  const key = String(malId);
  const prev = queue[key];
  if (prev && prev.kind === kind) return queue;
  return {
    ...queue,
    [key]: { malId, kind, enqueuedAt: prev?.enqueuedAt ?? now },
  };
}

export function dequeueOp(queue: SyncQueue, malId: number): SyncQueue {
  const key = String(malId);
  if (!(key in queue)) return queue;
  const next = { ...queue };
  delete next[key];
  return next;
}

/** Oldest first. */
export function orderedOps(queue: SyncQueue): QueueOp[] {
  return Object.values(queue).sort((a, b) => a.enqueuedAt - b.enqueuedAt);
}

export const MAX_ATTEMPTS = 8;

/** Exponential backoff for a failed flush: 5s, 10s, 20s ... capped at 10 min. */
export function backoffMs(attempt: number): number {
  return Math.min(5000 * 2 ** Math.max(0, attempt - 1), 10 * 60 * 1000);
}
