import {
  formatRank,
  levenshtein,
  matchTier,
  normalizeTitle,
  pickSuggestion,
  rankSearchResults,
  shouldAttemptTypoRecovery,
  titleSimilarity,
} from '../searchRanking';
import { kitsuTitleGroups } from '../searchSuggest';

jest.mock('@/cache/fetchWithSourceHealth', () => ({ fetchWithSourceHealth: jest.fn() }));

describe('normalizeTitle / levenshtein', () => {
  it('normalizes case, diacritics and punctuation', () => {
    expect(normalizeTitle("  Frieren: Beyond Journey's End ")).toBe('frieren beyond journey s end');
    expect(normalizeTitle('Pokémon')).toBe('pokemon');
    expect(normalizeTitle('Natsume Yuujinchou × Kumamoto-ken')).toBe('natsume yuujinchou kumamoto ken');
    expect(normalizeTitle(null)).toBe('');
  });
  it('computes edit distance', () => {
    expect(levenshtein('frieran', 'frieren')).toBe(1);
    expect(levenshtein('psyco', 'psycho')).toBe(1);
    expect(levenshtein('', 'abc')).toBe(3);
    expect(levenshtein('same', 'same')).toBe(0);
  });
});

describe('titleSimilarity', () => {
  it('tolerates typos', () => {
    expect(titleSimilarity('frieran', 'Sousou no Frieren')).toBeGreaterThan(0.8);
    expect(titleSimilarity('mob psyco', 'Mob Psycho 100')).toBeGreaterThan(0.8);
    expect(titleSimilarity('natsme yujinchou', 'Natsume Yuujinchou')).toBeGreaterThan(0.8);
  });
  it('scores unrelated titles low', () => {
    expect(titleSimilarity('frieran', 'One Piece')).toBeLessThan(0.5);
  });
});

describe('matchTier / formatRank', () => {
  it('detects exact and word-boundary prefix matches across variants', () => {
    expect(matchTier('natsume yuujinchou', ["Natsume's Book of Friends Season 1", 'Natsume Yuujinchou'])).toBe(0);
    expect(matchTier('natsume yuujinchou', ['Natsume Yuujinchou Shi'])).toBe(1);
    expect(matchTier('natsume yuujinchou', ['Zoku Natsume Yuujinchou'])).toBe(1);
    expect(matchTier('natsume yuujinchou', ['Natsume to Nyanko'])).toBe(2);
    expect(matchTier('mob', ['Mobile Suit Gundam'])).toBe(2);
  });
  it('orders formats', () => {
    expect(formatRank('TV')).toBeLessThan(formatRank('ONA'));
    expect(formatRank('MOVIE')).toBe(formatRank('TV_SHORT'));
    expect(formatRank('ONA')).toBeLessThan(formatRank('SPECIAL'));
    expect(formatRank('OVA')).toBeLessThan(formatRank(null));
  });
});

describe('rankSearchResults', () => {
  // Real AniList SEARCH_MATCH order for "natsume yuujinchou".
  const natsume = [
    { id: 'kumamoto', titles: ['Natsume Yuujinchou × Kumamoto-ken: Hitoyoshi Kuma de no Yasashii Jikan'], format: 'ONA', popularity: 1127 },
    { id: 's1', titles: ["Natsume's Book of Friends Season 1", 'Natsume Yuujinchou'], format: 'TV', popularity: 130860 },
    { id: 's4', titles: ["Natsume's Book of Friends Season 4", 'Natsume Yuujinchou Shi'], format: 'TV', popularity: 49963 },
    { id: 's3', titles: ["Natsume's Book of Friends Season 3", 'Natsume Yuujinchou San'], format: 'TV', popularity: 50016 },
    { id: 's2', titles: ["Natsume's Book of Friends Season 2", 'Zoku Natsume Yuujinchou'], format: 'TV', popularity: 52450 },
    { id: 'special', titles: ['Natsume Yuujinchou: Nyanko-sensei to Hajimete no Otsukai'], format: 'SPECIAL', popularity: 9000 },
  ];

  it('puts the exact main series first and demotes prefix-matching specials below TV sequels', () => {
    const ids = rankSearchResults(natsume, 'natsume yuujinchou').map((r) => r.id);
    expect(ids[0]).toBe('s1');
    expect(ids.slice(1, 3)).toEqual(['s3', 's4']); // TV prefix matches by popularity
    expect(ids.indexOf('kumamoto')).toBeGreaterThan(ids.indexOf('s4'));
    expect(ids.indexOf('special')).toBeGreaterThan(ids.indexOf('kumamoto'));
    // Zoku (TV, contains all tokens) outranks the Kumamoto ONA and the special.
    expect(ids.indexOf('s2')).toBeLessThan(ids.indexOf('kumamoto'));
  });

  it('prefers TV over specials and keeps API order for weak matches ("mob")', () => {
    const mob = [
      { id: 'mini', titles: ['Mob Psycho mini'], format: 'SPECIAL', popularity: 15780 },
      { id: 'ii', titles: ['Mob Psycho 100 II'], format: 'TV', popularity: 461462 },
      { id: 'i', titles: ['Mob Psycho 100'], format: 'TV', popularity: 646153 },
      { id: 'iii', titles: ['Mob Psycho 100 III'], format: 'TV', popularity: 274940 },
      { id: 'kubo', titles: ["Kubo Won't Let Me Be Invisible", 'Kubo-san wa Mob wo Yurusanai'], format: 'TV', popularity: 100017 },
      { id: 'nobody', titles: ["A Nobody's Way Up to an Exploration Hero"], format: 'TV', popularity: 34300 },
    ];
    expect(rankSearchResults(mob, 'mob').map((r) => r.id)).toEqual(['i', 'ii', 'iii', 'kubo', 'mini', 'nobody']);
  });

  it('falls back to `title` when `titles` is missing, and is a no-op without a query', () => {
    const items = [
      { title: 'Other', format: 'TV', popularity: 10 },
      { title: 'Frieren', format: 'SPECIAL', popularity: 1 },
    ];
    expect(rankSearchResults(items, 'frieren')[0].title).toBe('Frieren');
    expect(rankSearchResults(items, '  ')).toEqual(items);
    expect(rankSearchResults(items, 'frieren')).not.toBe(items);
  });
});

describe('pickSuggestion', () => {
  const kitsuFrieren = kitsuTitleGroups({
    data: [
      { attributes: { canonicalTitle: 'Sousou no Frieren', titles: { en: "Frieren: Beyond Journey's End", en_jp: 'Sousou no Frieren' } } },
      { attributes: { canonicalTitle: 'Sousou no Frieren 2nd Season', titles: {} } },
    ],
  });

  it('suggests the closest Kitsu title for a typo', () => {
    expect(kitsuFrieren[0]).toContain('Sousou no Frieren');
    expect(pickSuggestion('frieran', kitsuFrieren)).toMatch(/Frieren/);
    expect(pickSuggestion('mob psyco', [['Mob Psycho 100'], ['Mob Psycho 100 II']])).toBe('Mob Psycho 100');
  });

  // Real Kitsu filter[text]=frie order (page[limit]=3): Isshuukan Friends ranks above Frieren.
  const kitsuFrie = kitsuTitleGroups({
    data: [
      {
        attributes: {
          canonicalTitle: 'Isshuukan Friends.',
          titles: { en: 'One Week Friends', en_jp: 'Isshuukan Friends.', en_us: 'One Week Friends' },
          abbreviatedTitles: ['Isshuukan Friends.'],
        },
      },
      {
        attributes: {
          canonicalTitle: 'Sousou no Frieren',
          titles: { en: 'Frieren: Beyond Journey’s End', en_jp: 'Sousou no Frieren' },
          abbreviatedTitles: ['Frieren at the Funeral'],
        },
      },
      { attributes: { canonicalTitle: 'Manaria Friends', titles: { en: 'Mysteria Friends', en_jp: 'Manaria Friends' } } },
    ],
  });

  it('prefers a title starting with a partial query over mid-title word matches ("frie")', () => {
    expect(pickSuggestion('frie', kitsuFrie)).toBe('Frieren: Beyond Journey’s End');
    expect(pickSuggestion('Frie', kitsuFrie)).toMatch(/Frieren/);
    // Also when Frieren is only offered as its romaji title, after several "Friends" shows.
    expect(
      pickSuggestion('frie', [['Isshuukan Friends.', 'One Week Friends'], ['Manaria Friends'], ['Kemono Friends'], ['Frieren']])
    ).toBe('Frieren');
  });

  it('keeps typo correction and the full-word query working', () => {
    expect(pickSuggestion('frieren', kitsuFrie)).toMatch(/Frieren/);
    expect(pickSuggestion('frieran', kitsuFrie)).toMatch(/Frieren/);
    expect(pickSuggestion('mob psy', [['Kubo-san wa Mob wo Yurusanai'], ['Mob Psycho 100']])).toBe('Mob Psycho 100');
  });

  it('returns null for unrelated candidates or when the query already matches', () => {
    expect(pickSuggestion('frieran', [['One Piece'], ['Naruto']])).toBeNull();
    expect(pickSuggestion('Mob Psycho 100', [['mob psycho 100']])).toBeNull();
    expect(pickSuggestion('', kitsuFrieren)).toBeNull();
  });
});

describe('shouldAttemptTypoRecovery', () => {
  it('only for real queries with sparse results', () => {
    expect(shouldAttemptTypoRecovery('frieran', 0)).toBe(true);
    expect(shouldAttemptTypoRecovery('frieran', 2)).toBe(true);
    expect(shouldAttemptTypoRecovery('frieren', 10)).toBe(false);
    expect(shouldAttemptTypoRecovery('ab', 0)).toBe(false);
  });
});
