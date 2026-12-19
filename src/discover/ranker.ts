import { cardVector, cosine } from './profile';
import type { Rng } from './rng';
import type { Candidate, FeedMode, Reason, Vec } from './types';

export interface ScoreContext {
  profile: Vec;
  rng: Rng;
  /** Genre/tag sets of the most recent not-interested items (for the dissimilarity penalty). */
  nopeSets: ReadonlyArray<ReadonlySet<string>>;
}

export interface ScoreBreakdown {
  affinity: number;
  quality: number;
  recSupport: number;
  popPrior: number;
  jitter: number;
  nopeSim: number;
  total: number;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

export function featureSet(c: Candidate): Set<string> {
  const s = new Set<string>();
  for (const g of c.card.genres) s.add(`g:${g}`);
  for (const t of c.card.tags.slice(0, 5)) s.add(`t:${t.name}`);
  return s;
}

export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export function scoreCandidate(c: Candidate, ctx: ScoreContext): ScoreBreakdown {
  const affinity = Math.max(0, cosine(ctx.profile, cardVector(c.card)));
  const quality = c.card.score == null ? 0.3 : clamp01((c.card.score - 60) / 30);
  const rr = c.recRating ?? 0;
  const recSupport =
    c.source === 'rec'
      ? clamp01(Math.log1p(Math.max(0, rr)) / Math.log1p(60) + 0.15 * Math.max(0, (c.seedCount ?? 1) - 1))
      : 0;
  const popPrior = clamp01(Math.log10(Math.max(1, c.card.popularity)) / 5.5);
  const jitter = ctx.rng();
  const fs = featureSet(c);
  let nopeSim = 0;
  for (const n of ctx.nopeSets) nopeSim = Math.max(nopeSim, jaccard(fs, n));
  const total =
    0.45 * affinity + 0.2 * quality + 0.15 * recSupport + 0.08 * popPrior + 0.12 * jitter - 0.6 * nopeSim;
  return { affinity, quality, recSupport, popPrior, jitter, nopeSim, total };
}

export function rankCandidates(cands: readonly Candidate[], ctx: ScoreContext): Array<{ c: Candidate; s: ScoreBreakdown }> {
  return cands.map((c) => ({ c, s: scoreCandidate(c, ctx) })).sort((a, b) => b.s.total - a.s.total);
}

/** Honest label: reports where the card really came from. */
export function reasonFor(c: Candidate, mode: FeedMode = 'foryou'): Reason {
  if (c.source === 'rec' && c.seedTitle) {
    return {
      kind: 'seed',
      label: `Because you liked ${c.seedTitle}`,
      seedPrefix: 'Because you liked ',
      seed: { title: c.seedTitle, titleEnglish: c.seedTitleEnglish, titleRomaji: c.seedTitleRomaji },
    };
  }
  if (c.source === 'taste' && c.poolGenre) {
    return { kind: 'genre', label: `Popular in ${c.poolGenre}` };
  }
  if (c.source === 'explore') {
    if (c.flavor === 'gem') return { kind: 'gem', label: 'Hidden gem' };
    if (c.flavor === 'trending') return { kind: 'trending', label: 'Trending now' };
    return { kind: 'different', label: mode === 'surprise' ? 'Surprise pick' : 'Something different' };
  }
  return { kind: 'trending', label: 'Trending now' };
}

/**
 * Greedy pick that honors hard diversity rules: no two adjacent cards from the same seed and at
 * most 2 of the same primary genre inside any window of 5. `recent` is what was already shown
 * (most recent last) so the rules hold across batch boundaries.
 */
export function applyHardRules(ordered: readonly Candidate[], recent: readonly Candidate[]): Candidate[] {
  const pool = [...ordered];
  const out: Candidate[] = [];
  const history = [...recent];
  while (pool.length > 0) {
    const prev = history[history.length - 1];
    const window = history.slice(-4);
    let pickIdx = -1;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i];
      if (prev && c.seedMalId != null && prev.seedMalId === c.seedMalId) continue;
      const pg = c.card.genres[0];
      if (pg && window.filter((w) => w.card.genres[0] === pg).length >= 2) continue;
      pickIdx = i;
      break;
    }
    // If every remaining candidate violates a rule, relax rather than stall the feed.
    if (pickIdx === -1) pickIdx = 0;
    const [chosen] = pool.splice(pickIdx, 1);
    out.push(chosen);
    history.push(chosen);
  }
  return out;
}
