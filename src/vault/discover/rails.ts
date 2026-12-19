/** Home rails and "See all" lists. Pure data -> VaultPoolSpec bases. */
import { VAULT_UI } from '../label';
import type { VaultPoolSpec } from '../types';

export type RailId = 'trending' | 'popular' | 'top' | 'fresh';
export type RailBase = Omit<VaultPoolSpec, 'page'>;

export const RAIL_BASES: Record<RailId, RailBase> = {
  trending: { sort: 'TRENDING_DESC' },
  popular: { sort: 'POPULARITY_DESC' },
  top: { sort: 'SCORE_DESC', minScore: 70 },
  fresh: { sort: 'START_DATE_DESC', statusNot: 'NOT_YET_RELEASED' },
};

export const RAIL_TITLES: Record<RailId, string> = {
  trending: VAULT_UI.rails.trending,
  popular: VAULT_UI.rails.popular,
  top: VAULT_UI.rails.top,
  fresh: VAULT_UI.rails.fresh,
};

export const isRailId = (v: string): v is RailId => v in RAIL_BASES;

/** First entry per title from history (newest first), with resume info. */
export function latestPerTitle<T extends { anilistId: number }>(history: readonly T[], limit = 12): T[] {
  const seen = new Set<number>();
  const out: T[] = [];
  for (const h of history) {
    if (seen.has(h.anilistId)) continue;
    seen.add(h.anilistId);
    out.push(h);
    if (out.length >= limit) break;
  }
  return out;
}

/** Episode to resume/start given the last history entry; ratio is progress/duration. */
export function nextEpisodeFor(
  last: { episodeNumber: number } | undefined,
  ratio: number,
  totalEpisodes: number | null
): number {
  if (!last) return 1;
  if (ratio >= 0.9) {
    const next = last.episodeNumber + 1;
    return totalEpisodes && next > totalEpisodes ? last.episodeNumber : next;
  }
  return last.episodeNumber;
}
