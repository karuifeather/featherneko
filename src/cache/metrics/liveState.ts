/**
 * Reads live (non-persisted) cache state for the insights UI: source health/budget and the
 * cache index entry counts. Kept out of metrics/index.ts to avoid import cycles with the
 * network layer (which records metrics).
 */

import { getSourceSnapshot } from '../source/sourceHealth';
import { getIndexEntries, ensureIndexLoaded } from '../persistent/cacheIndex';
import type { NetSource } from '../source/sourceConfig';

export const INSIGHT_SOURCES: NetSource[] = ['anilist', 'kitsu', 'jikan', 'mal', 'aniskip', 'animefillerlist', 'anizip', 'provider'];

export interface LiveSourceState {
  source: string;
  health: string;
  openUntil: number;
  rateLimitedUntil: number;
  backoffMs: number;
  budgetRemaining: number;
  budgetLimit: number;
}

export interface LiveNamespaceState {
  namespace: string;
  entries: number;
  negativeEntries: number;
}

export function readLiveSources(sources: NetSource[] = INSIGHT_SOURCES): LiveSourceState[] {
  return sources.map((source) => {
    const s = getSourceSnapshot(source);
    return {
      source,
      health: s.health,
      openUntil: s.openUntil,
      rateLimitedUntil: s.rateLimitedUntil,
      backoffMs: s.backoffMs,
      budgetRemaining: s.budget.headerRemaining ?? s.budget.remaining,
      budgetLimit: s.budget.perMinute,
    };
  });
}

export function readLiveNamespaces(): LiveNamespaceState[] {
  const by = new Map<string, LiveNamespaceState>();
  for (const e of getIndexEntries()) {
    const n = by.get(e.namespace) ?? { namespace: e.namespace, entries: 0, negativeEntries: 0 };
    n.entries++;
    if (e.negative) n.negativeEntries++;
    by.set(e.namespace, n);
  }
  return [...by.values()];
}

/** Load the persisted index (idempotent) so counts are meaningful, then read live state. */
export async function readLiveCacheState(): Promise<{ sources: LiveSourceState[]; namespaces: LiveNamespaceState[] }> {
  await ensureIndexLoaded().catch(() => {});
  return { sources: readLiveSources(), namespaces: readLiveNamespaces() };
}
