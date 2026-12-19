import { getDisplayTitle, getAllTitles, normalizeTitleLanguage, titleFields } from '../displayTitle';

describe('getDisplayTitle', () => {
  const anilist = { english: "Frieren: Beyond Journey's End", romaji: 'Sousou no Frieren', native: '葬送のフリーレン' };

  it('AniList shape follows preference with fallback', () => {
    expect(getDisplayTitle(anilist, 'english')).toBe("Frieren: Beyond Journey's End");
    expect(getDisplayTitle(anilist, 'romaji')).toBe('Sousou no Frieren');
    expect(getDisplayTitle({ english: null, romaji: 'Sousou no Frieren' }, 'english')).toBe('Sousou no Frieren');
    expect(getDisplayTitle({ english: 'X', romaji: null }, 'romaji')).toBe('X');
  });

  it('falls back to native / userPreferred / fallback', () => {
    expect(getDisplayTitle({ native: '葬送' })).toBe('葬送');
    expect(getDisplayTitle({ userPreferred: 'UP' })).toBe('UP');
    expect(getDisplayTitle({}, 'english', 'Unknown')).toBe('Unknown');
    expect(getDisplayTitle(null)).toBe('');
  });

  it('Jikan shape: title is romaji, title_english english', () => {
    const j = { title: 'Sousou no Frieren', title_english: "Frieren: Beyond Journey's End", title_japanese: '葬送' };
    expect(getDisplayTitle(j, 'english')).toBe("Frieren: Beyond Journey's End");
    expect(getDisplayTitle(j, 'romaji')).toBe('Sousou no Frieren');
    expect(getDisplayTitle({ title: 'Romaji', title_english: null }, 'english')).toBe('Romaji');
  });

  it('Jikan titles[] array', () => {
    const j = { titles: [{ type: 'Default', title: 'Romaji T' }, { type: 'English', title: 'English T' }] };
    expect(getDisplayTitle(j, 'english')).toBe('English T');
    expect(getDisplayTitle(j, 'romaji')).toBe('Romaji T');
  });

  it('stored entries: both saved, or legacy single string', () => {
    const stored = { title: 'Legacy', titleEnglish: 'Eng', titleRomaji: 'Rom' };
    expect(getDisplayTitle(stored, 'english')).toBe('Eng');
    expect(getDisplayTitle(stored, 'romaji')).toBe('Rom');
    expect(getDisplayTitle({ title: 'Legacy' }, 'romaji')).toBe('Legacy');
    expect(getDisplayTitle({ title: 'Legacy', titleRomaji: 'Rom' }, 'english')).toBe('Rom');
    expect(getDisplayTitle('Plain')).toBe('Plain');
  });

  it('nested title object (anime with title: {english, romaji})', () => {
    expect(getDisplayTitle({ title: anilist }, 'romaji')).toBe('Sousou no Frieren');
  });

  it('getAllTitles dedupes', () => {
    expect(getAllTitles({ english: 'A', romaji: 'A', native: 'B' })).toEqual(['A', 'B']);
    expect(getAllTitles(anilist, 'romaji')[0]).toBe('Sousou no Frieren');
  });

  it('normalizeTitleLanguage', () => {
    expect(normalizeTitleLanguage('romaji')).toBe('romaji');
    expect(normalizeTitleLanguage(undefined)).toBe('english');
  });

  it('titleFields stores both languages with an English-first legacy title', () => {
    expect(titleFields({ english: 'E', romaji: 'R' })).toEqual({ title: 'E', titleEnglish: 'E', titleRomaji: 'R' });
    expect(titleFields({ english: null, romaji: 'R' })).toEqual({ title: 'R', titleRomaji: 'R' });
    expect(titleFields(null, 'Unknown')).toEqual({ title: 'Unknown' });
    // round trip: a stored entry resolves per preference
    const stored = titleFields({ english: 'E', romaji: 'R' });
    expect(getDisplayTitle(stored, 'romaji')).toBe('R');
  });

  it('sortWatchlist by title uses the display title', () => {
    const { sortWatchlist } = require('../animeUi');
    const items = [{ malId: 1, title: 'B', titleRomaji: 'A', addedAt: 1 }, { malId: 2, title: 'A', titleRomaji: 'B', addedAt: 2 }];
    const dt = (i: { title: string; titleRomaji?: string }) => getDisplayTitle(i, 'romaji');
    expect(sortWatchlist(items, 'title', {}, dt).map((i: { malId: number }) => i.malId)).toEqual([1, 2]);
  });
});
