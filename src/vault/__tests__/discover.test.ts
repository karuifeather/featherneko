import { mulberry32 } from '@/discover/rng';
import {
  VaultFeedEngine, buildProfile, rerankQueue, exploreRate, isEligible, mix, profileStrength, reasonFor, scoreCard,
  type EngineInput, type VaultCandidate,
} from '../discover/engine';
import {
  DEFAULT_FILTERS, countActiveFilters, filtersToSpec, isEmptySearch, specKey, toggleIn,
} from '../discover/filters';
import { VAULT_GENRES, isHiddenGenre, visibleGenres } from '../discover/taxonomy';
import { latestPerTitle, nextEpisodeFor } from '../discover/rails';
import { buildVaultPoolQuery, normalizeVaultDetail } from '../queries';
import { clearVaultCache, vaultCached, vaultKey } from '../memCache';
import type { VaultCard } from '../types';

const card = (id: number, over: Partial<VaultCard> = {}): VaultCard => ({
  anilistId: id, malId: null, title: `T${id}`, cover: 'c.jpg', coverColor: null, banner: null,
  genres: ['Fantasy'], tags: [], score: 70, popularity: 5000, format: 'TV', status: 'FINISHED',
  episodes: 12, year: 2020, description: '', ...over,
});
const cand = (id: number, source: 'taste' | 'explore' = 'taste', over: Partial<VaultCard> = {}): VaultCandidate => ({
  card: card(id, over), source,
});
const noEx = { dismissed: new Set<number>(), liked: new Set<number>(), seen: new Set<number>() };
const input = (over: Partial<EngineInput> = {}): EngineInput => ({
  mode: 'foryou', profile: {}, strength: 0, exclusions: noEx, ...over,
});

describe('vault feed engine (pure)', () => {
  it('builds a profile from likes and scores matching cards higher', () => {
    const profile = buildProfile([{ genres: ['Romance'], tags: ['Harem'] }, { genres: ['Romance'], tags: [] }]);
    expect(profile['g:Romance']).toBe(2);
    expect(profile['t:Harem']).toBe(0.5);
    const rng = () => 0;
    const match = scoreCard(card(1, { genres: ['Romance'] }), profile, rng);
    const other = scoreCard(card(2, { genres: ['Mecha'] }), profile, rng);
    expect(match).toBeGreaterThan(other);
  });

  it('strength and explore rate', () => {
    expect(profileStrength(0)).toBe(0);
    expect(profileStrength(100)).toBe(1);
    expect(exploreRate(0, 'surprise')).toBeGreaterThan(exploreRate(1, 'foryou'));
    expect(exploreRate(1, 'foryou')).toBeGreaterThanOrEqual(0.2);
  });

  it('eligibility drops dismissed, liked, seen, coverless and recap titles', () => {
    expect(isEligible(card(1), noEx)).toBe(true);
    expect(isEligible(card(1), { ...noEx, dismissed: new Set([1]) })).toBe(false);
    expect(isEligible(card(1), { ...noEx, liked: new Set([1]) })).toBe(false);
    expect(isEligible(card(1), { ...noEx, seen: new Set([1]) })).toBe(false);
    expect(isEligible(card(1, { cover: '' }), noEx)).toBe(false);
    expect(isEligible(card(1, { title: 'Show Recap' }), noEx)).toBe(false);
  });

  it('mix never duplicates, drains both pools, and breaks genre runs', () => {
    const taste = [1, 2, 3, 4].map((i) => cand(i, 'taste', { genres: ['A'] }));
    const explore = [5, 6].map((i) => cand(i, 'explore', { genres: ['B'] }));
    const pools = { taste, explore };
    const out = mix(pools, 10, 0, mulberry32(1));
    expect(out.map((c) => c.card.anilistId).sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(pools.taste.length + pools.explore.length).toBe(0);
    // eps=0 prefers taste, but after two A's in a row a different genre is chosen only when from pool has one
    const pools2 = { taste: [cand(1, 'taste', { genres: ['A'] }), cand(2, 'taste', { genres: ['A'] }), cand(3, 'taste', { genres: ['B'] })], explore: [] };
    const out2 = mix(pools2, 3, 0, mulberry32(1));
    expect(out2.map((c) => c.card.anilistId)).toEqual([1, 2, 3]);
  });

  it('reasons are honest to the source', () => {
    expect(reasonFor({ ...cand(1), poolGenre: 'Romance' })).toEqual({ kind: 'genre', genre: 'Romance' });
    expect(reasonFor({ ...cand(1, 'explore'), flavor: 'trending' }).kind).toBe('trending');
    expect(reasonFor({ ...cand(1, 'explore'), flavor: 'gem' }).kind).toBe('gem');
  });

  it('engine loads, filters, ranks and never repeats', async () => {
    const calls: unknown[] = [];
    let n = 100;
    const fetchPage = jest.fn(async (spec: any) => {
      calls.push(spec);
      return { cards: Array.from({ length: 12 }, () => card(n++)), hasNextPage: true };
    });
    const eng = new VaultFeedEngine(fetchPage, mulberry32(7));
    const inp = input({ profile: buildProfile([{ genres: ['Romance'], tags: [] }]), strength: 0.5 });
    await eng.load(inp);
    expect(eng.size()).toBe(24);
    const a = eng.take(6, inp);
    const b = eng.take(6, inp);
    const ids = [...a, ...b].map((c) => c.card.anilistId);
    expect(new Set(ids).size).toBe(12);
    // taste pages are filtered to the liked genre
    expect(calls.some((s: any) => s.genreIn?.[0] === 'Romance')).toBe(true);
  });

  it('applies exclusions on load and reports exhaustion after empty loads', async () => {
    const eng = new VaultFeedEngine(async () => ({ cards: [card(1)], hasNextPage: false }), mulberry32(1));
    const inp = input({ exclusions: { ...noEx, dismissed: new Set([1]) } });
    for (let i = 0; i < 3; i++) await eng.load(inp);
    expect(eng.size()).toBe(0);
    expect(eng.exhausted).toBe(true);
  });

  it('a failing network is a failure, not exhaustion', async () => {
    const eng = new VaultFeedEngine(async () => { throw new Error('offline'); }, mulberry32(1));
    for (let i = 0; i < 4; i++) await eng.load(input());
    expect(eng.failed).toBe(true);
    expect(eng.exhausted).toBe(false);
  });

  it('restore puts unseen cards back', async () => {
    const eng = new VaultFeedEngine(async () => ({ cards: [], hasNextPage: false }), mulberry32(1));
    const c = cand(9);
    eng.restore([c]);
    expect(eng.take(1, input())[0].card.anilistId).toBe(9);
  });
});

describe('vault filters', () => {
  it('maps filters to a vault spec', () => {
    const f = { ...DEFAULT_FILTERS, query: ' hi ', genres: ['Comedy'], tags: ['School'], year: 2021, sort: 'SCORE_DESC' as const };
    expect(filtersToSpec(f, 2)).toEqual({ page: 2, perPage: 24, sort: 'SCORE_DESC', search: 'hi', genreIn: ['Comedy'], tagIn: ['School'], year: 2021 });
    expect(filtersToSpec(DEFAULT_FILTERS, 1)).toEqual({ page: 1, perPage: 24, sort: 'POPULARITY_DESC' });
  });
  it('counts active filters and detects empty search', () => {
    expect(isEmptySearch(DEFAULT_FILTERS)).toBe(true);
    expect(isEmptySearch({ ...DEFAULT_FILTERS, query: ' ' })).toBe(true);
    expect(isEmptySearch({ ...DEFAULT_FILTERS, genres: ['A'] })).toBe(false);
    expect(countActiveFilters({ ...DEFAULT_FILTERS, genres: ['A', 'B'], year: 2020, sort: 'SCORE_DESC' })).toBe(4);
  });
  it('toggleIn and specKey are stable', () => {
    expect(toggleIn(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleIn(['a', 'b'], 'a')).toEqual(['b']);
    expect(specKey({ page: 1, sort: 'SCORE_DESC', year: undefined })).toBe(specKey({ sort: 'SCORE_DESC', page: 1 }));
  });
  it('year/status/idNotIn reach the query and stay adult-scoped', () => {
    const { query, variables } = buildVaultPoolQuery({ page: 1, sort: 'START_DATE_DESC', year: 2020, statusNot: 'NOT_YET_RELEASED', status: 'RELEASING', idNotIn: [1] });
    expect(query).toContain('seasonYear: $year');
    expect(query).toContain('status_not: $statusNot');
    expect(query).toContain('id_not_in: $idNotIn');
    expect(query).toContain('isAdult: true');
    expect(variables).toMatchObject({ year: 2020, statusNot: 'NOT_YET_RELEASED', status: 'RELEASING', idNotIn: [1] });
  });
});

describe('taxonomy and rails', () => {
  it('genre list is complete-ish and hides the redundant flag genre', () => {
    expect(VAULT_GENRES.length).toBeGreaterThanOrEqual(17);
    expect(VAULT_GENRES.some(isHiddenGenre)).toBe(false);
    expect(visibleGenres(['Romance', 'Hent' + 'ai'])).toEqual(['Romance']);
    expect(visibleGenres(['Ecchi', 'Comedy'])).toEqual(['Comedy']);
    expect(VAULT_GENRES).not.toContain('Ecchi');
  });
  it('latestPerTitle keeps the newest entry per title', () => {
    const h = [{ anilistId: 1, e: 3 }, { anilistId: 2, e: 1 }, { anilistId: 1, e: 2 }];
    expect(latestPerTitle(h).map((x) => x.e)).toEqual([3, 1]);
  });
  it('nextEpisodeFor resumes or advances', () => {
    expect(nextEpisodeFor(undefined, 0, 12)).toBe(1);
    expect(nextEpisodeFor({ episodeNumber: 3 }, 0.4, 12)).toBe(3);
    expect(nextEpisodeFor({ episodeNumber: 3 }, 0.95, 12)).toBe(4);
    expect(nextEpisodeFor({ episodeNumber: 12 }, 0.95, 12)).toBe(12);
  });
});

describe('vault detail + memory cache', () => {
  const media = (id: number, adult = true) => ({
    id, isAdult: adult, title: { romaji: `R${id}` }, coverImage: { large: 'c' }, genres: [], tags: [], popularity: 1,
  });
  it('normalizes details and drops non-adult recommendations', () => {
    const d = normalizeVaultDetail({
      ...media(1), nextAiringEpisode: { episode: 5, airingAt: 99 }, startDate: { year: 2022 },
      studios: { nodes: [{ name: 'S' }] },
      recommendations: { nodes: [{ mediaRecommendation: media(2) }, { mediaRecommendation: media(3, false) }, { mediaRecommendation: media(1) }] },
    });
    expect(d?.nextEpisode).toBe(5);
    expect(d?.studios).toEqual(['S']);
    expect(d?.recommendations.map((c) => c.anilistId)).toEqual([2]);
    expect(normalizeVaultDetail(media(9, false))).toBeNull();
  });
  it('memory cache dedupes in-flight, enforces prefix, and clears', async () => {
    const fn = jest.fn(async () => 5);
    const [a, b] = await Promise.all([vaultCached(vaultKey('x'), fn), vaultCached(vaultKey('x'), fn)]);
    expect([a, b]).toEqual([5, 5]);
    expect(fn).toHaveBeenCalledTimes(1);
    await vaultCached(vaultKey('x'), fn);
    expect(fn).toHaveBeenCalledTimes(1);
    clearVaultCache();
    await vaultCached(vaultKey('x'), fn);
    expect(fn).toHaveBeenCalledTimes(2);
    await expect(vaultCached('pool:x', fn)).rejects.toThrow();
  });
});

describe('rerankQueue', () => {
  const qi = (id: number, genres: string[]) => ({ cand: cand(id, 'taste', { genres, score: 70, popularity: 5000 }) });
  const q = [qi(1, ['Fantasy']), qi(2, ['Fantasy']), qi(3, ['Romance']), qi(4, ['Fantasy']), qi(5, ['Romance'])];
  it('keeps seen/visible items in place and promotes matches in the tail', () => {
    const out = rerankQueue(q, 1, buildProfile([{ genres: ['Romance'], tags: [] }]));
    expect(out.slice(0, 2).map((x) => x.cand.card.anilistId)).toEqual([1, 2]);
    expect(out.slice(2).map((x) => x.cand.card.anilistId)).toEqual([3, 5, 4]);
    expect(out).toHaveLength(5);
  });
  it('is stable for an empty profile and does not mutate input', () => {
    const ids = q.map((x) => x.cand.card.anilistId);
    expect(rerankQueue(q, 0, {}).map((x) => x.cand.card.anilistId)).toEqual(ids);
    expect(q.map((x) => x.cand.card.anilistId)).toEqual(ids);
  });
  it('handles pin beyond the end', () => {
    expect(rerankQueue(q, 99, {})).toHaveLength(5);
  });
});

describe('tag-centric browse taxonomy', () => {
  const {
    VAULT_TAG_SECTIONS, VAULT_CURATED_TAGS, VAULT_POPULAR_TAGS, VAULT_BROWSE_GENRES, popularTagsFromCards,
  } = require('../discover/taxonomy');
  const { VAULT_UI } = require('../label');

  it('sections are non-empty, labelled, and de-duplicated in the curated list', () => {
    for (const s of VAULT_TAG_SECTIONS) {
      expect(s.tags.length).toBeGreaterThan(0);
      expect(typeof VAULT_UI.genres.sections[s.id]).toBe('string');
    }
    expect(new Set(VAULT_CURATED_TAGS).size).toBe(VAULT_CURATED_TAGS.length);
    expect(VAULT_POPULAR_TAGS.every((t: string) => VAULT_CURATED_TAGS.includes(t))).toBe(true);
    expect(VAULT_BROWSE_GENRES.some(isHiddenGenre)).toBe(false);
  });
  it('popularTagsFromCards counts once per card, ignores weak/hidden tags, sorts by frequency', () => {
    const t = (name: string, rank = 80) => ({ name, rank });
    const cards = [
      { tags: [t('A'), t('A'), t('B')] },
      { tags: [t('A'), t('C', 10), t('B')] },
      { tags: [t('B'), t('Hent' + 'ai')] },
    ];
    expect(popularTagsFromCards(cards, 5)).toEqual(['B', 'A']);
    expect(popularTagsFromCards(cards, 1)).toEqual(['B']);
  });
});
