/**
 * Compact, vault-only feed engine. Pure and UI-agnostic: it never reads or writes the main
 * app's taste state. Reuses the main app's pure helpers (seeded RNG, vector cosine).
 *
 * Pools: `taste` (fetched per liked genre) and `explore` (trending / gems / random pages).
 * Ranking: affinity (cosine of like-profile vs card) + quality + popularity prior + jitter.
 */
import { cardVector, cosine } from '@/discover/profile';
import { randInt, weightedIndex, type Rng } from '@/discover/rng';
import type { VaultCard, VaultPoolSpec } from '../types';
import type { VaultLike } from '@/state/vaultSlice';
import { isHiddenGenre, VAULT_GENRES } from './taxonomy';

export type VaultFeedMode = 'foryou' | 'surprise';
export type VaultSource = 'taste' | 'explore';

export interface VaultCandidate {
  card: VaultCard;
  source: VaultSource;
  poolGenre?: string;
  flavor?: 'gem' | 'wild' | 'trending';
}

export interface VaultFeedItem {
  cand: VaultCandidate;
  /** Neutral, honest reason key; the UI maps it to copy. */
  reason: { kind: 'genre' | 'gem' | 'wild' | 'trending' | 'top'; genre?: string };
}

export type Vec = Record<string, number>;

/** Like-profile: genre/tag counts as a sparse vector (g:/t: keys, as in the main ranker). */
export function buildProfile(likes: readonly Pick<VaultLike, 'genres' | 'tags'>[]): Vec {
  const v: Vec = {};
  for (const l of likes) {
    for (const g of l.genres) v[`g:${g}`] = (v[`g:${g}`] ?? 0) + 1;
    for (const t of l.tags) v[`t:${t}`] = (v[`t:${t}`] ?? 0) + 0.5;
  }
  return v;
}

export function profileStrength(likeCount: number): number {
  return Math.min(1, Math.max(0, likeCount / 8));
}

/** Probability that a slot is an explore card. */
export function exploreRate(strength: number, mode: VaultFeedMode): number {
  if (mode === 'surprise') return 0.7;
  return Math.max(0.2, 0.6 - 0.4 * strength);
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

export function scoreCard(card: VaultCard, profile: Vec, rng: Rng): number {
  const affinity = Math.max(0, cosine(profile, cardVector(card)));
  const quality = card.score == null ? 0.3 : clamp01((card.score - 60) / 30);
  const pop = clamp01(Math.log10(Math.max(1, card.popularity)) / 5.5);
  return 0.5 * affinity + 0.2 * quality + 0.1 * pop + 0.2 * rng();
}

export function rank(cands: readonly VaultCandidate[], profile: Vec, rng: Rng): VaultCandidate[] {
  return cands
    .map((c) => ({ c, s: scoreCard(c.card, profile, rng) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.c);
}

/**
 * Re-sort the not-yet-shown part of an emitted queue with an updated profile. Indices
 * 0..pinnedThrough (seen and currently visible) are untouched. Deterministic (no jitter) and
 * stable for equal scores; dismissed/liked/seen ids are not removed here, only reordered.
 */
export function rerankQueue<T extends { cand: VaultCandidate }>(
  queue: readonly T[],
  pinnedThrough: number,
  profile: Vec
): T[] {
  const head = queue.slice(0, Math.max(0, pinnedThrough + 1));
  const tail = queue.slice(head.length);
  if (tail.length < 2) return queue.slice();
  const sorted = tail
    .map((it, i) => ({ it, i, s: scoreCard(it.cand.card, profile, () => 0.5) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.it);
  return [...head, ...sorted];
}

export interface FeedExclusions {
  dismissed: ReadonlySet<number>;
  liked: ReadonlySet<number>;
  seen: ReadonlySet<number>;
}

export function isEligible(card: VaultCard, ex: FeedExclusions): boolean {
  if (!card.cover) return false;
  // Recap compilations are noise in a discovery feed.
  if (/\b(recap|digest)\b/i.test(card.title)) return false;
  return !ex.dismissed.has(card.anilistId) && !ex.liked.has(card.anilistId) && !ex.seen.has(card.anilistId);
}

/**
 * Mix two ranked pools by slot: deterministic given rng. Never emits an id twice and avoids
 * the same primary genre more than twice in a row when an alternative exists.
 */
export function mix(
  pools: { taste: VaultCandidate[]; explore: VaultCandidate[] },
  n: number,
  eps: number,
  rng: Rng
): VaultCandidate[] {
  const out: VaultCandidate[] = [];
  const t = [...pools.taste];
  const e = [...pools.explore];
  const run = (c: VaultCandidate) => c.card.genres[0];
  while (out.length < n && (t.length > 0 || e.length > 0)) {
    let from = rng() < eps ? e : t;
    if (from.length === 0) from = from === e ? t : e;
    let idx = 0;
    if (out.length >= 2) {
      const last = run(out[out.length - 1]);
      if (last && last === run(out[out.length - 2])) {
        const alt = from.findIndex((c) => run(c) !== last);
        if (alt >= 0) idx = alt;
      }
    }
    out.push(from.splice(idx, 1)[0]);
  }
  pools.taste = t;
  pools.explore = e;
  return out;
}

export function reasonFor(c: VaultCandidate): VaultFeedItem['reason'] {
  if (c.source === 'taste' && c.poolGenre) return { kind: 'genre', genre: c.poolGenre };
  if (c.flavor === 'gem') return { kind: 'gem' };
  if (c.flavor === 'trending') return { kind: 'trending' };
  if (c.flavor === 'wild') return { kind: 'wild' };
  return { kind: 'top' };
}

export type FetchPage = (spec: VaultPoolSpec) => Promise<{ cards: VaultCard[]; hasNextPage: boolean }>;

export interface EngineInput {
  mode: VaultFeedMode;
  profile: Vec;
  strength: number;
  exclusions: FeedExclusions;
}

const POOL_LOW = { taste: 8, explore: 6 } as const;

export class VaultFeedEngine {
  taste: VaultCandidate[] = [];
  explore: VaultCandidate[] = [];
  /** Consecutive loads that added nothing (network errors excluded). */
  empty = 0;
  /** True when the last load had requests and every one of them failed (offline). */
  failed = false;
  private emitted = new Set<number>();
  private cursors: Record<string, number> = {};
  private tick = 0;
  private loading: Promise<void> | null = null;

  constructor(private fetchPage: FetchPage, private rng: Rng) {}

  get exhausted(): boolean {
    return this.empty >= 3 && this.taste.length + this.explore.length === 0;
  }

  size(): number {
    return this.taste.length + this.explore.length;
  }

  reset(): void {
    this.taste = [];
    this.explore = [];
    this.emitted.clear();
    this.empty = 0;
  }

  /** Return unshown cards (e.g. before a re-rank after a Like). */
  restore(cands: readonly VaultCandidate[]): void {
    for (const c of cands) {
      this.emitted.delete(c.card.anilistId);
      this[c.source].unshift(c);
    }
  }

  pickGenre(profile: Vec): string {
    const ranked = Object.entries(profile)
      .filter(([k, w]) => k.startsWith('g:') && w > 0 && !isHiddenGenre(k.slice(2)))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    if (ranked.length === 0) return VAULT_GENRES[randInt(this.rng, 0, VAULT_GENRES.length - 1)];
    return ranked[weightedIndex(this.rng, ranked.map(([, w]) => w))][0].slice(2);
  }

  load(input: EngineInput): Promise<void> {
    if (this.loading) return this.loading;
    this.loading = this.doLoad(input).finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async doLoad(input: EngineInput): Promise<void> {
    const before = this.size();
    const jobs: Promise<VaultCandidate[]>[] = [];
    if (this.taste.length < POOL_LOW.taste) jobs.push(this.loadTaste(input));
    if (this.explore.length < POOL_LOW.explore) jobs.push(this.loadExplore(input));
    const settled = await Promise.allSettled(jobs);
    const have = new Set([...this.taste, ...this.explore].map((c) => c.card.anilistId));
    for (const r of settled) {
      if (r.status !== 'fulfilled') continue;
      for (const c of r.value) {
        const id = c.card.anilistId;
        if (have.has(id) || this.emitted.has(id) || !isEligible(c.card, input.exclusions)) continue;
        have.add(id);
        this[c.source].push(c);
      }
    }
    const allOk = settled.every((r) => r.status === 'fulfilled');
    this.failed = settled.length > 0 && settled.every((r) => r.status === 'rejected');
    if (this.size() === before && allOk) this.empty++;
    else if (this.size() > before) this.empty = 0;
  }

  private async loadTaste(input: EngineInput): Promise<VaultCandidate[]> {
    const genre = this.pickGenre(input.profile);
    const sort = this.tick++ % 2 === 0 ? 'SCORE_DESC' : 'POPULARITY_DESC';
    const key = `${genre}|${sort}`;
    const page = this.cursors[key] ?? 1;
    const res = await this.fetchPage({ page, perPage: 24, sort, genreIn: [genre], minScore: 55 });
    this.cursors[key] = res.hasNextPage ? page + 1 : 1;
    return res.cards.map((card) => ({ card, source: 'taste' as const, poolGenre: genre }));
  }

  private async loadExplore(input: EngineInput): Promise<VaultCandidate[]> {
    const cold = input.mode === 'foryou' && input.strength < 0.2;
    const flavor: 'gem' | 'wild' | 'trending' = cold ? 'trending' : this.tick++ % 2 === 0 ? 'wild' : 'gem';
    let spec: VaultPoolSpec;
    if (flavor === 'trending') {
      const page = this.cursors.trending ?? 1;
      spec = { page, perPage: 24, sort: 'TRENDING_DESC' };
    } else if (flavor === 'gem') {
      spec = { page: randInt(this.rng, 1, 4), perPage: 24, sort: 'SCORE_DESC', minScore: 72 };
    } else {
      spec = { page: randInt(this.rng, 1, 8), perPage: 24, sort: 'POPULARITY_DESC', minScore: 60 };
    }
    const res = await this.fetchPage(spec);
    if (flavor === 'trending') this.cursors.trending = res.hasNextPage ? spec.page + 1 : 1;
    return res.cards.map((card) => ({ card, source: 'explore' as const, flavor }));
  }

  /** Rank pools with the current profile, mix, mark emitted. */
  take(n: number, input: EngineInput): VaultCandidate[] {
    for (const s of ['taste', 'explore'] as const) {
      const ok = this[s].filter((c) => isEligible(c.card, input.exclusions));
      this[s] = rank(ok, input.profile, this.rng);
    }
    const pools = { taste: this.taste, explore: this.explore };
    const out = mix(pools, n, exploreRate(input.strength, input.mode), this.rng);
    this.taste = pools.taste;
    this.explore = pools.explore;
    out.forEach((c) => this.emitted.add(c.card.anilistId));
    return out;
  }
}
