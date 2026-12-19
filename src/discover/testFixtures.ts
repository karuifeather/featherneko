import type { Candidate, DiscoverCard } from './types';

export function card(malId: number, over: Partial<DiscoverCard> = {}): DiscoverCard {
  return {
    malId,
    anilistId: malId,
    title: `Show ${malId}`,
    cover: '',
    coverColor: null,
    banner: null,
    genres: ['Action'],
    tags: [],
    score: 75,
    popularity: 20000,
    format: 'TV',
    status: 'FINISHED',
    episodes: 12,
    year: 2020,
    description: '',
    prequelMalIds: [],
    ...over,
  };
}

export function cand(malId: number, over: Partial<Candidate> = {}, c: Partial<DiscoverCard> = {}): Candidate {
  return { card: card(malId, c), source: 'taste', ...over };
}
