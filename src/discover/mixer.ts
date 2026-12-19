import type { Candidate, CandidateSource, FeedMode } from './types';

/** ε: 30% explore for a cold profile down to 12% for a strong one; Surprise forces 60%. */
export function exploreRate(strength: number, mode: FeedMode): number {
  if (mode === 'surprise') return 0.6;
  const s = Math.max(0, Math.min(1, strength));
  return 0.3 - 0.18 * s;
}

/**
 * Deterministic 10-slot pattern (not coin flips) so the feed rhythm is predictable:
 * explore = round(10ε); the rest splits 65% rec / 35% taste. Slots are spread evenly.
 */
export function slotPattern(eps: number): CandidateSource[] {
  const nX = Math.round(eps * 10);
  const nR = Math.round((10 - nX) * 0.65);
  const nT = 10 - nX - nR;
  const counts: Record<CandidateSource, number> = { rec: nR, taste: nT, explore: nX };
  const out: CandidateSource[] = [];
  const placed: Record<CandidateSource, number> = { rec: 0, taste: 0, explore: 0 };
  for (let slot = 0; slot < 10; slot++) {
    // Pick the source that is furthest behind its ideal share at this point.
    let best: CandidateSource = 'rec';
    let bestDef = -Infinity;
    for (const s of ['rec', 'taste', 'explore'] as CandidateSource[]) {
      if (placed[s] >= counts[s]) continue;
      const def = ((slot + 1) * counts[s]) / 10 - placed[s];
      if (def > bestDef) {
        bestDef = def;
        best = s;
      }
    }
    placed[best]++;
    out.push(best);
  }
  return out;
}

/** Surprise must not turn into For you when explore runs thin: rec is the last resort there. */
const SURPRISE_FALLBACK_ORDER: Record<CandidateSource, CandidateSource[]> = {
  rec: ['explore', 'taste'],
  taste: ['explore', 'rec'],
  explore: ['taste', 'rec'],
};

/** Max share of recommendation-based ("Because you liked…") cards in Surprise. */
export const SURPRISE_REC_SHARE = 0.3;

const FALLBACK_ORDER: Record<CandidateSource, CandidateSource[]> = {
  rec: ['taste', 'explore'],
  taste: ['rec', 'explore'],
  explore: ['taste', 'rec'],
};

export interface Pools {
  rec: Candidate[];
  taste: Candidate[];
  explore: Candidate[];
}

/**
 * Take `n` candidates following the slot pattern; an empty source hands its slots to the next.
 * Pools must already be ranked best-first. Mutates the pools (items taken are removed).
 */
export function takeMixed(
  pools: Pools,
  n: number,
  eps: number,
  startSlot = 0,
  opts: { surprise?: boolean } = {}
): Candidate[] {
  const pattern = slotPattern(eps);
  const fallback = opts.surprise ? SURPRISE_FALLBACK_ORDER : FALLBACK_ORDER;
  const recCap = opts.surprise ? Math.max(1, Math.ceil(n * SURPRISE_REC_SHARE)) : Infinity;
  const out: Candidate[] = [];
  let recTaken = 0;
  for (let i = 0; i < n; i++) {
    const want = pattern[(startSlot + i) % pattern.length];
    const order: CandidateSource[] = [want, ...fallback[want]];
    // In Surprise, rec past its cap is only used when nothing else is left.
    const allowed = order.filter((s) => s !== 'rec' || recTaken < recCap);
    const src =
      allowed.find((s) => pools[s].length > 0) ?? order.find((s) => pools[s].length > 0);
    if (!src) break;
    if (src === 'rec') recTaken++;
    out.push(pools[src].shift()!);
  }
  return out;
}
