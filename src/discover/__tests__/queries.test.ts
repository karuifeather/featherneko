import { buildPoolQuery, MAX_TAGS, normalizeMedia, pickCover, stripDescription } from '../queries';
import { mergeSeedRecs } from '../sources';
import { card } from '../testFixtures';

jest.mock('@/cache/anilistGraphql', () => ({ anilistGraphql: jest.fn() }));
jest.mock('@/cache/query', () => ({ cachedQuery: jest.fn() }));
jest.mock('@/cache/net/priorityContext', () => ({ runWithPriority: (_p: string, fn: () => unknown) => fn() }));

describe('queries', () => {
  it('only declares variables that are used', () => {
    const { query, variables } = buildPoolQuery({ page: 2, sort: 'SCORE_DESC', genreIn: ['Action'], minScore: 62 });
    expect(query).toContain('genre_in: $genreIn');
    expect(query).toContain('averageScore_greater: $minScore');
    expect(query).not.toContain('genre_not_in');
    expect(query).not.toContain('popularity_lesser');
    expect(variables).toEqual({ page: 2, sort: ['SCORE_DESC'], genreIn: ['Action'], minScore: 62 });
  });

  it('always excludes adult content', () => {
    expect(buildPoolQuery({ page: 1, sort: 'TRENDING_DESC' }).query).toContain('isAdult: false');
  });

  it('strips html and truncates descriptions', () => {
    expect(stripDescription('A<br>B <i>c</i>')).toBe('A B c');
    expect(stripDescription(null)).toBe('');
    expect(stripDescription('x'.repeat(500)).length).toBe(400);
  });

  it('normalizes media: drops adult / no MAL id, removes spoiler tags, finds prequels', () => {
    expect(normalizeMedia({ idMal: null, title: { english: 'x' } })).toBeNull();
    expect(normalizeMedia({ idMal: 1, isAdult: true, title: { english: 'x' } })).toBeNull();
    const c = normalizeMedia({
      id: 5,
      idMal: 1,
      isAdult: false,
      title: { english: null, romaji: 'Romaji' },
      coverImage: { extraLarge: 'xl', large: 'l', color: '#fff' },
      genres: ['Action'],
      tags: [
        { name: 'Good', rank: 80, isMediaSpoiler: false, isGeneralSpoiler: false },
        { name: 'Spoil', rank: 90, isMediaSpoiler: true, isGeneralSpoiler: false },
      ],
      relations: {
        edges: [
          { relationType: 'PREQUEL', node: { idMal: 7, type: 'ANIME' } },
          { relationType: 'PREQUEL', node: { idMal: 8, type: 'MANGA' } },
          { relationType: 'SEQUEL', node: { idMal: 9, type: 'ANIME' } },
        ],
      },
    })!;
    expect(c.title).toBe('Romaji');
    expect(c.cover).toBe('xl');
    expect(c.tags).toEqual([{ name: 'Good', rank: 80 }]);
    expect(c.prequelMalIds).toEqual([7]);
  });

  it('pickCover prefers extraLarge and falls back for old/partial payloads', () => {
    expect(pickCover({ extraLarge: 'xl', large: 'l', medium: 'm' })).toBe('xl');
    expect(pickCover({ large: 'l', medium: 'm' })).toBe('l');
    expect(pickCover({ medium: 'm' })).toBe('m');
    expect(pickCover(null)).toBe('');
  });

  it('treats parent / side-story / summary relations like prequels (franchise movies)', () => {
    const c = normalizeMedia({
      idMal: 1, isAdult: false, title: { english: 'Conan Movie' },
      relations: { edges: [
        { relationType: 'PARENT', node: { idMal: 235, type: 'ANIME' } },
        { relationType: 'SIDE_STORY', node: { idMal: 236, type: 'ANIME' } },
        { relationType: 'ADAPTATION', node: { idMal: 237, type: 'MANGA' } },
        { relationType: 'CHARACTER', node: { idMal: 238, type: 'ANIME' } },
      ] },
    })!;
    expect(c.prequelMalIds).toEqual([235, 236]);
  });

  it('does not request OVAs in pool queries', () => {
    expect(buildPoolQuery({ page: 1, sort: 'SCORE_DESC' }).query).not.toContain('OVA');
  });

  it('keeps only the strongest non-spoiler tags to bound cache size', () => {
    const tags = Array.from({ length: 40 }, (_, i) => ({ name: `T${i}`, rank: i + 1, isMediaSpoiler: false, isGeneralSpoiler: false }));
    const c = normalizeMedia({ idMal: 1, isAdult: false, title: { english: 'x' }, tags })!;
    expect(c.tags).toHaveLength(MAX_TAGS);
    expect(c.tags[0].rank).toBe(40);
  });

  it('merges recommendations across seeds, summing ratings and keeping the best seed', () => {
    const out = mergeSeedRecs([
      { seedMalId: 1, seedTitle: 'A', recs: [{ rating: 10, card: card(100) }, { rating: 3, card: card(101) }] },
      { seedMalId: 2, seedTitle: 'B', recs: [{ rating: 25, card: card(100) }] },
    ]);
    const hundred = out.find((c) => c.card.malId === 100)!;
    expect(hundred.seedCount).toBe(2);
    expect(hundred.recRating).toBe(35);
    expect(hundred.seedTitle).toBe('B'); // highest single rating wins attribution
    expect('_best' in hundred).toBe(false);
    expect(out.find((c) => c.card.malId === 101)!.seedTitle).toBe('A');
  });
});
