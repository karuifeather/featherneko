import { buildVaultPoolQuery, normalizeVaultMedia } from '../queries';

const media = (over: any = {}) => ({
  id: 77,
  idMal: null,
  isAdult: true,
  title: { english: null, romaji: 'Romaji' },
  coverImage: { large: 'c.jpg' },
  genres: ['G'],
  tags: [
    { name: 'low', rank: 10 },
    { name: 'high', rank: 90 },
    { name: 'spoil', rank: 99, isMediaSpoiler: true },
  ],
  averageScore: 70,
  popularity: 5,
  description: '<b>hi</b><br>there',
  ...over,
});

describe('vault queries', () => {
  it('only declares used variables and supports all filters', () => {
    const { query, variables } = buildVaultPoolQuery({
      page: 2, sort: 'POPULARITY_DESC', search: ' foo ', genreIn: ['A'], genreNotIn: ['B'], tagIn: ['T'], minScore: 60, perPage: 99,
    });
    for (const frag of ['search: $search', 'genre_in: $genreIn', 'genre_not_in: $genreNotIn', 'tag_in: $tagIn', 'averageScore_greater: $minScore']) {
      expect(query).toContain(frag);
    }
    expect(variables).toMatchObject({ page: 2, perPage: 50, search: 'foo', sort: ['POPULARITY_DESC'] });
    const bare = buildVaultPoolQuery({ page: 1, sort: 'SCORE_DESC' });
    expect(bare.query).not.toContain('$search');
    expect(bare.query).not.toContain('tag_in');
  });

  it('normalizes adult media keyed by anilist id without requiring idMal', () => {
    const c = normalizeVaultMedia(media())!;
    expect(c.anilistId).toBe(77);
    expect(c.malId).toBeNull();
    expect(c.title).toBe('Romaji');
    expect(c.tags.map((t) => t.name)).toEqual(['high', 'low']);
    expect(c.description).toBe('hi there');
  });

  it('rejects non-adult or malformed media', () => {
    expect(normalizeVaultMedia(media({ isAdult: false }))).toBeNull();
    expect(normalizeVaultMedia(media({ isAdult: undefined }))).toBeNull();
    expect(normalizeVaultMedia(media({ id: undefined }))).toBeNull();
    expect(normalizeVaultMedia(media({ title: {} }))).toBeNull();
    expect(normalizeVaultMedia(null)).toBeNull();
  });
});

describe('vault cover selection', () => {
  it('prefers extraLarge, falls back to large (old cached payloads)', () => {
    expect(normalizeVaultMedia(media({ coverImage: { extraLarge: 'xl', large: 'l' } }))!.cover).toBe('xl');
    expect(normalizeVaultMedia(media({ coverImage: { large: 'l' } }))!.cover).toBe('l');
    expect(normalizeVaultMedia(media({ coverImage: undefined }))!.cover).toBe('');
  });
});
