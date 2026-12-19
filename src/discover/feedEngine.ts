/**
 * Feed engine: owns the candidate pools and decides what to fetch next. UI-agnostic; the hook
 * feeds it fresh profile/filter inputs on every call so session adaptation is just "restore the
 * unseen tail and take again".
 */
import { applyHardRules, rankCandidates, featureSet } from './ranker';
import { exploreRate, takeMixed, type Pools } from './mixer';
import { filterCandidates, type FilterContext } from './filters';
import { fetchPoolPage, fetchSeedRecs } from './sources';
import { randInt, weightedIndex, type Rng } from './rng';
import { topGenres } from './profile';
import { MATURE_GENRE, type Candidate, type ExploreFlavor, type FeedMode, type Vec } from './types';
import type { PoolSpec } from './queries';

export const FALLBACK_GENRES = ['Action', 'Comedy', 'Drama', 'Fantasy', 'Romance', 'Sci-Fi', 'Slice of Life'];

export interface SeedRef {
  malId: number;
  title: string;
}

export interface EngineInput {
  mode: FeedMode;
  mature: boolean;
  /** Combined profile P (see combineProfile). */
  profile: Vec;
  strength: number;
  /** Seeds best-first: liked → completed → watching → plan. */
  seeds: SeedRef[];
  seedGenres: string[];
  filter: FilterContext;
  /** Last 20 not-interested items as feature sets. */
  nopeSets: ReadonlyArray<ReadonlySet<string>>;
}

export interface EngineOptions {
  rng: Rng;
  cursors?: Record<string, number>;
  seedUsedAt?: Record<string, number>;
  onCursor?: (key: string, page: number) => void;
  onSeedUsed?: (ids: number[]) => void;
}

const POOL_LOW = { rec: 6, taste: 8, explore: 5 } as const;

export class FeedEngine {
  pools: Pools = { rec: [], taste: [], explore: [] };
  /** 0 normal → 1 relaxed thresholds + skips → 2 trending → 3 exhausted. */
  level = 0;
  private emitted = new Set<number>();
  private cursors: Record<string, number>;
  private seedUsedAt: Record<string, number>;
  private tick = 0;
  private slot = 0;
  /** Seeds already requested this session. */
  private usedSeeds = new Set<number>();
  private loading: Promise<void> | null = null;

  constructor(private opts: EngineOptions) {
    this.cursors = { ...(opts.cursors ?? {}) };
    this.seedUsedAt = { ...(opts.seedUsedAt ?? {}) };
  }

  get exhausted(): boolean {
    return this.level >= 3 && this.poolSize() === 0;
  }

  poolSize(): number {
    return this.pools.rec.length + this.pools.taste.length + this.pools.explore.length;
  }

  reset(): void {
    this.pools = { rec: [], taste: [], explore: [] };
    this.level = 0;
    this.emitted.clear();
    this.usedSeeds.clear();
    this.slot = 0;
  }

  /** Make a seed eligible again and first in the next rec batch (used right after a Like). */
  prioritizeSeed(malId: number): void {
    this.usedSeeds.delete(malId);
    this.seedUsedAt[malId] = 0;
  }

  /** Forget everything pulled in on behalf of a seed (used when its Like is undone). */
  dropSeed(malId: number): void {
    this.pools.rec = this.pools.rec.filter((c) => c.seedMalId !== malId);
  }

  /** Return unshown candidates (e.g. the queue tail before a re-rank). */
  restore(cands: readonly Candidate[]): void {
    for (const c of cands) {
      this.emitted.delete(c.card.malId);
      this.pools[c.source].unshift(c);
    }
  }

  /** Fill pools that are running low. Concurrent calls share one in-flight load. */
  load(input: EngineInput, background: boolean, opts?: { forceRec?: boolean }): Promise<void> {
    if (this.loading) return this.loading;
    this.loading = this.doLoad(input, background, opts?.forceRec === true).finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async doLoad(input: EngineInput, background: boolean, forceRec: boolean): Promise<void> {
    const before = this.poolSize();
    const jobs: Promise<Candidate[]>[] = [];
    if (forceRec || this.pools.rec.length < POOL_LOW.rec) jobs.push(this.loadRec(input, background));
    if (this.pools.taste.length < POOL_LOW.taste) jobs.push(this.loadTaste(input, background));
    if (this.pools.explore.length < POOL_LOW.explore) jobs.push(this.loadExplore(input, background));
    const settled = await Promise.allSettled(jobs);
    const fresh: Candidate[] = [];
    for (const r of settled) if (r.status === 'fulfilled') fresh.push(...r.value);

    const ctx = { ...input.filter, relaxSeen: this.level >= 1 };
    const usable = filterCandidates(
      fresh.filter((c) => !this.emitted.has(c.card.malId)),
      ctx
    );
    for (const c of usable) {
      const dup = [...this.pools.rec, ...this.pools.taste, ...this.pools.explore].some(
        (p) => p.card.malId === c.card.malId
      );
      if (!dup) this.pools[c.source].push(c);
    }
    const added = this.poolSize() - before;
    // Network failures must not burn relaxation levels: only escalate on genuinely empty answers.
    const allOk = settled.every((r) => r.status === 'fulfilled');
    if (added === 0 && allOk && this.poolSize() === 0) this.level = Math.min(3, this.level + 1);
  }

  private async loadRec(input: EngineInput, background: boolean): Promise<Candidate[]> {
    const fresh = input.seeds.filter((s) => !this.usedSeeds.has(s.malId));
    if (fresh.length === 0) return [];
    // Seeds arrive best-first; rotate so least-recently-used seeds win among the top candidates.
    const batch = [...fresh]
      .slice(0, 18)
      .sort((a, b) => (this.seedUsedAt[a.malId] ?? 0) - (this.seedUsedAt[b.malId] ?? 0))
      .slice(0, 6);
    batch.forEach((s) => this.usedSeeds.add(s.malId));
    const now = Date.now();
    batch.forEach((s) => (this.seedUsedAt[s.malId] = now));
    this.opts.onSeedUsed?.(batch.map((s) => s.malId));
    return fetchSeedRecs(
      batch.map((s) => s.malId),
      background
    );
  }

  private matureExclusion(input: EngineInput): string[] {
    return input.mature ? [] : [MATURE_GENRE];
  }

  private pickGenre(input: EngineInput): string {
    const ranked = topGenres(input.profile, 6).filter((g) => input.mature || g !== MATURE_GENRE);
    const pool = ranked.length > 0 ? ranked : input.seedGenres.length > 0 ? input.seedGenres : FALLBACK_GENRES;
    const weights = pool.map((g, i) => Math.max(0.1, input.profile[`g:${g}`] ?? 1) / (1 + i * 0.15));
    return pool[weightedIndex(this.opts.rng, weights)];
  }

  private async loadTaste(input: EngineInput, background: boolean): Promise<Candidate[]> {
    const genre = this.pickGenre(input);
    const sort = this.tick++ % 2 === 0 ? 'SCORE_DESC' : 'POPULARITY_DESC';
    const cursorKey = `${genre}|${sort}`;
    const page = this.cursors[cursorKey] ?? 1;
    const relaxed = this.level >= 1;
    const spec: PoolSpec = {
      page,
      sort,
      genreIn: [genre],
      genreNotIn: this.matureExclusion(input),
      minScore: relaxed ? 55 : 62,
      minPopularity: relaxed ? 1000 : 3000,
    };
    const res = await fetchPoolPage(spec, background);
    // null = the request failed with nothing cached; that is not the same as an empty page.
    if (!res) throw new Error('discover: taste page unavailable');
    const next = res.hasNextPage ? page + 1 : 1;
    this.cursors[cursorKey] = next;
    this.opts.onCursor?.(cursorKey, next);
    return res.cards.map((card) => ({ card, source: 'taste' as const, poolGenre: genre }));
  }

  private exploreFlavor(input: EngineInput): ExploreFlavor {
    if (this.level >= 2) return 'trending';
    if (input.mode === 'foryou' && input.strength < 0.2) return 'trending';
    return this.tick++ % 2 === 0 ? 'wild' : 'gem';
  }

  private async loadExplore(input: EngineInput, background: boolean): Promise<Candidate[]> {
    const flavor = this.exploreFlavor(input);
    const avoid = [
      ...topGenres(input.profile, 3).filter((g) => g !== MATURE_GENRE),
      ...this.matureExclusion(input),
    ];
    let spec: PoolSpec;
    if (flavor === 'trending') {
      const key = 'trending';
      spec = { page: this.cursors[key] ?? 1, sort: 'TRENDING_DESC', genreNotIn: this.matureExclusion(input) };
    } else if (flavor === 'gem') {
      spec = {
        page: randInt(this.opts.rng, 1, 5),
        sort: 'SCORE_DESC',
        genreNotIn: avoid,
        minScore: 75,
        maxPopularity: 25000,
        minPopularity: 1500,
      };
    } else {
      spec = {
        page: randInt(this.opts.rng, 1, 15),
        sort: 'SCORE_DESC',
        genreNotIn: avoid,
        minScore: 65,
        minPopularity: 3000,
      };
    }
    const res = await fetchPoolPage(spec, background);
    if (!res) throw new Error('discover: explore page unavailable');
    if (flavor === 'trending') {
      const next = res.hasNextPage ? spec.page + 1 : 1;
      this.cursors.trending = next;
      this.opts.onCursor?.('trending', next);
    }
    return res.cards.map((card) => ({ card, source: 'explore' as const, flavor }));
  }

  /** Rank pools with the current profile, mix by slot pattern, enforce diversity. */
  take(n: number, input: EngineInput, recent: readonly Candidate[]): Candidate[] {
    const ctx = { profile: input.profile, rng: this.opts.rng, nopeSets: input.nopeSets };
    const filterCtx = { ...input.filter, relaxSeen: this.level >= 1 };
    for (const s of ['rec', 'taste', 'explore'] as const) {
      const ok = filterCandidates(this.pools[s], filterCtx);
      this.pools[s] = rankCandidates(ok, ctx).map((r) => r.c);
    }
    const eps = exploreRate(input.strength, input.mode);
    const raw = takeMixed(this.pools, n, eps, this.slot, { surprise: input.mode === 'surprise' });
    this.slot += raw.length;
    const ordered = applyHardRules(raw, recent);
    ordered.forEach((c) => this.emitted.add(c.card.malId));
    return ordered;
  }
}

/** Convenience for building the nope feature sets from card data. */
export function nopeFeatureSets(cards: ReadonlyArray<Pick<Candidate['card'], 'genres' | 'tags'>>) {
  return cards.map((c) => featureSet({ card: c as Candidate['card'], source: 'taste' }));
}
