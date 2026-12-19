/**
 * Taste-profile math. Weights live in two maps (genres, tags) but are combined as one sparse
 * vector with `g:` / `t:` prefixed keys when ranking.
 */
import type { ActionKind, DiscoverCard, Vec } from './types';

export const HALF_LIFE_MS = 90 * 24 * 60 * 60 * 1000;
export const W_MIN = -5;
export const W_MAX = 10;
export const TAG_MIN_RANK = 50;
export const TAG_CAP = 150;
export const PRUNE_BELOW = 0.05;

/** Delta applied to each genre (and rank-scaled tag) of the card for an action. */
export const SIGNAL_DELTA: Record<ActionKind, number> = {
  like: 3,
  watchlist: 2,
  watched: 1.5,
  /** "Loved it?" upgrade on top of `watched` (1.5 + 1.5 = 3). */
  loved: 1.5,
  open: 0.5,
  dwell: 0.2,
  skip: -0.25,
  nope: -1,
};

/** Fast skips only touch tags, never genres (a skip says little about a whole genre). */
export const TAGS_ONLY: ReadonlySet<ActionKind> = new Set(['skip']);

export type Weights = Record<string, number>;

export const gKey = (g: string) => `g:${g}`;
export const tKey = (t: string) => `t:${t}`;

export function cardVector(card: Pick<DiscoverCard, 'genres' | 'tags'>): Vec {
  const v: Vec = {};
  for (const g of card.genres ?? []) v[gKey(g)] = 1;
  for (const t of card.tags ?? []) {
    if (t.rank >= TAG_MIN_RANK) v[tKey(t.name)] = t.rank / 100;
  }
  return v;
}

const clamp = (n: number) => Math.max(W_MIN, Math.min(W_MAX, n));

/** Apply a delta to genre and tag weight maps (mutates the given maps; safe on immer drafts). */
export function applyDelta(
  genreW: Weights,
  tagW: Weights,
  genres: readonly string[],
  tags: ReadonlyArray<readonly [string, number]>,
  delta: number,
  tagsOnly = false
): void {
  if (!tagsOnly) {
    for (const g of genres) genreW[g] = clamp((genreW[g] ?? 0) + delta);
  }
  for (const [name, rank] of tags) {
    if (rank < TAG_MIN_RANK) continue;
    tagW[name] = clamp((tagW[name] ?? 0) + delta * (rank / 100));
  }
  capTags(tagW);
}

/** Drop the smallest |w| tag keys until the map is within TAG_CAP. */
export function capTags(tagW: Weights, cap = TAG_CAP): void {
  const keys = Object.keys(tagW);
  if (keys.length <= cap) return;
  keys
    .sort((a, b) => Math.abs(tagW[a]) - Math.abs(tagW[b]))
    .slice(0, keys.length - cap)
    .forEach((k) => delete tagW[k]);
}

export function decayFactor(elapsedMs: number): number {
  if (elapsedMs <= 0) return 1;
  return Math.pow(0.5, elapsedMs / HALF_LIFE_MS);
}

/** Multiply every weight by `factor` and prune near-zero keys (mutates). */
export function decayWeights(w: Weights, factor: number): void {
  if (factor >= 1) return;
  for (const k of Object.keys(w)) {
    const next = w[k] * factor;
    if (Math.abs(next) < PRUNE_BELOW) delete w[k];
    else w[k] = next;
  }
}

export function weightsToVec(genreW: Weights, tagW: Weights): Vec {
  const v: Vec = {};
  for (const [k, w] of Object.entries(genreW)) v[gKey(k)] = w;
  for (const [k, w] of Object.entries(tagW)) v[tKey(k)] = w;
  return v;
}

export interface ImplicitItem {
  genres: readonly string[];
  tags: ReadonlyArray<readonly [string, number]>;
  weight: number;
}

/** Fold already-known library items (watchlist/history) into a vector. */
export function buildImplicitVec(items: readonly ImplicitItem[]): Vec {
  const g: Weights = {};
  const t: Weights = {};
  for (const it of items) applyDelta(g, t, it.genres, it.tags, it.weight);
  return weightsToVec(g, t);
}

export function addVec(a: Vec, b: Vec, scale = 1): Vec {
  const out: Vec = { ...a };
  for (const [k, w] of Object.entries(b)) out[k] = (out[k] ?? 0) + w * scale;
  return out;
}

/** Scale so the largest |weight| is 1; keeps relative shape comparable across profiles. */
export function normalizeVec(v: Vec): Vec {
  let max = 0;
  for (const w of Object.values(v)) max = Math.max(max, Math.abs(w));
  if (max === 0) return {};
  const out: Vec = {};
  for (const [k, w] of Object.entries(v)) out[k] = w / max;
  return out;
}

/** P = normalize(implicit + explicit + seedGenres*2) + 0.5 * session */
export function combineProfile(parts: {
  implicit: Vec;
  explicit: Vec;
  seedGenres: readonly string[];
  session: Vec;
}): Vec {
  let base: Vec = addVec(parts.implicit, parts.explicit);
  for (const g of parts.seedGenres) base[gKey(g)] = (base[gKey(g)] ?? 0) + 2;
  return addVec(normalizeVec(base), parts.session, 0.5);
}

export function cosine(profile: Vec, item: Vec): number {
  let dot = 0;
  let np = 0;
  let ni = 0;
  for (const w of Object.values(profile)) np += w * w;
  for (const [k, w] of Object.entries(item)) {
    ni += w * w;
    const p = profile[k];
    if (p) dot += p * w;
  }
  if (np === 0 || ni === 0) return 0;
  return dot / (Math.sqrt(np) * Math.sqrt(ni));
}

/** 0..1: how much real signal we have. 15 positive signals = fully warm. */
export function profileStrength(positiveExplicit: number, implicitItems: number): number {
  return Math.min(1, Math.max(0, (positiveExplicit + implicitItems) / 15));
}

/** Top positive genres, strongest first. */
export function topGenres(profile: Vec, n: number): string[] {
  return Object.entries(profile)
    .filter(([k, w]) => k.startsWith('g:') && w > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k]) => k.slice(2));
}

export function topTags(profile: Vec, n: number): string[] {
  return Object.entries(profile)
    .filter(([k, w]) => k.startsWith('t:') && w > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k]) => k.slice(2));
}

/** Decaying in-session vector: each action first shrinks the vector then adds its delta. */
export const SESSION_HALF_LIFE_ACTIONS = 10;
export function updateSession(session: Vec, card: Pick<DiscoverCard, 'genres' | 'tags'>, delta: number): Vec {
  const f = Math.pow(0.5, 1 / SESSION_HALF_LIFE_ACTIONS);
  const out: Vec = {};
  for (const [k, w] of Object.entries(session)) {
    const n = w * f;
    if (Math.abs(n) >= PRUNE_BELOW) out[k] = n;
  }
  const cv = cardVector(card);
  for (const [k, w] of Object.entries(cv)) out[k] = (out[k] ?? 0) + w * delta * 0.3;
  return out;
}
