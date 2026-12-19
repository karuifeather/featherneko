/**
 * The persistent part of the Discover taste profile, shared by the feed (useDiscoverFeed) and the
 * "Your taste" screen so the two can never drift. The feed adds a short-lived session vector on
 * top (combineProfile's `session`); that part is not persisted and is not shown.
 */
import { combineProfile, gKey, normalizeVec, profileStrength, weightsToVec } from './profile';
import { MATURE_GENRE, type ActionKind, type Vec } from './types';
import type { TasteState } from '@/state/tasteSlice';

export const POSITIVE_KINDS: ReadonlySet<ActionKind> = new Set(['like', 'watchlist', 'watched', 'loved']);

export interface TasteParts {
  /** Weights learned from explicit Discover actions (likes, nopes, skips, watchlist adds...). */
  explicit: Vec;
  /** Number of positive explicit events (drives profile strength). */
  positives: number;
}

export function tasteParts(taste: Pick<TasteState, 'genreW' | 'tagW' | 'events'>): TasteParts {
  return {
    explicit: weightsToVec(taste.genreW, taste.tagW),
    positives: Object.values(taste.events).filter((e) => POSITIVE_KINDS.has(e.k)).length,
  };
}

export interface TasteRow {
  name: string;
  /** Combined weight, scaled so the strongest |weight| in the profile is 1 (what the ranker uses). */
  weight: number;
  /** Raw contributions before scaling. */
  fromActions: number;
  fromLibrary: number;
  fromPicks: number;
}

export interface TasteSummary {
  profile: Vec;
  /** 0..1 (15 positive signals = fully warm). */
  strength: number;
  seedGenres: string[];
  likedGenres: TasteRow[];
  dislikedGenres: TasteRow[];
  likedTags: TasteRow[];
  dislikedTags: TasteRow[];
  counts: { likes: number; watchlisted: number; watched: number; nopes: number; library: number };
}

export interface SummarizeInput {
  taste: Pick<TasteState, 'genreW' | 'tagW' | 'events' | 'seedGenres'>;
  implicitVec: Vec;
  implicitCount: number;
  mature: boolean;
  /** Rows per list. */
  limit?: number;
}

/** True for mature keys hidden from a non-mature profile view (the feed also filters them out). */
const isHiddenMature = (key: string, mature: boolean) => !mature && key === gKey(MATURE_GENRE);

export function summarizeTaste({ taste, implicitVec, implicitCount, mature, limit = 8 }: SummarizeInput): TasteSummary {
  const { explicit, positives } = tasteParts(taste);
  const seedGenres = taste.seedGenres.filter((g) => mature || g !== MATURE_GENRE);
  // Same formula as the feed, minus the in-session vector.
  const profile = combineProfile({ implicit: implicitVec, explicit, seedGenres: taste.seedGenres, session: {} });
  const scaled = normalizeVec(profile);

  const rows = (prefix: 'g:' | 't:') =>
    Object.entries(scaled)
      .filter(([k, w]) => k.startsWith(prefix) && Math.abs(w) >= 0.02 && !isHiddenMature(k, mature))
      .map(([k, w]): TasteRow => {
        const name = k.slice(2);
        return {
          name,
          weight: w,
          fromActions: explicit[k] ?? 0,
          fromLibrary: implicitVec[k] ?? 0,
          fromPicks: prefix === 'g:' && taste.seedGenres.includes(name) ? 2 : 0,
        };
      });

  const pos = (r: TasteRow[]) => r.filter((x) => x.weight > 0).sort((a, b) => b.weight - a.weight).slice(0, limit);
  const neg = (r: TasteRow[]) => r.filter((x) => x.weight < 0).sort((a, b) => a.weight - b.weight).slice(0, limit);
  const genres = rows('g:');
  const tags = rows('t:');

  const events = Object.values(taste.events).filter((e) => mature || !e.g.includes(MATURE_GENRE));
  const count = (k: ActionKind) => events.filter((e) => e.k === k).length;

  return {
    profile,
    strength: profileStrength(positives, implicitCount),
    seedGenres,
    likedGenres: pos(genres),
    dislikedGenres: neg(genres),
    likedTags: pos(tags),
    dislikedTags: neg(tags),
    counts: {
      likes: count('like'),
      watchlisted: count('watchlist'),
      watched: count('watched') + count('loved'),
      nopes: count('nope'),
      library: implicitCount,
    },
  };
}
