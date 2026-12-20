import {
  animeDeepLink,
  animeWebLink,
  buildAnimeShare,
  parseAnimeLink,
  rewriteIncomingPath,
} from '../shareLinks';

describe('animeDeepLink / animeWebLink', () => {
  it('builds the canonical deep link from the MAL id', () => {
    expect(animeDeepLink(21)).toBe('featherneko://anime/details/21');
  });

  it('prefers AniList and falls back to MAL', () => {
    expect(animeWebLink({ malId: 21, anilistId: 21 })).toBe('https://anilist.co/anime/21');
    expect(animeWebLink({ malId: 5114, anilistId: 5114 })).toBe('https://anilist.co/anime/5114');
    expect(animeWebLink({ malId: 52991, anilistId: 0 })).toBe('https://myanimelist.net/anime/52991');
    expect(animeWebLink({ malId: 52991, anilistId: null })).toBe('https://myanimelist.net/anime/52991');
    expect(animeWebLink({ malId: 0, anilistId: undefined })).toBeNull();
  });
});

describe('buildAnimeShare', () => {
  it('puts title and both links in the message', () => {
    const s = buildAnimeShare({ title: 'Frieren', malId: 52991, anilistId: 154587 });
    expect(s.title).toBe('Frieren');
    expect(s.url).toBe('https://anilist.co/anime/154587');
    expect(s.message).toBe(
      'Frieren\nhttps://anilist.co/anime/154587\nOpen in FeatherNeko: featherneko://anime/details/52991'
    );
  });

  it('uses the MAL page for MAL-only entries', () => {
    const s = buildAnimeShare({ title: 'X', malId: 7 });
    expect(s.message).toContain('https://myanimelist.net/anime/7');
    expect(s.url).toBe('https://myanimelist.net/anime/7');
  });

  it('prefixes the episode', () => {
    const s = buildAnimeShare({ title: 'Frieren', malId: 52991, episodeNumber: 3 });
    expect(s.title).toBe('Episode 3 of Frieren');
    expect(s.message.startsWith('Episode 3 of Frieren\n')).toBe(true);
    expect(s.message).toContain('featherneko://anime/details/52991');
  });
});

describe('parseAnimeLink', () => {
  it.each([
    ['featherneko://anime/details/21', 21],
    ['featherneko://anime/21', 21],
    ['featherneko:///anime/21/', 21],
    ['featherneko://anime/21?ref=share', 21],
    ['/anime/details/21', 21],
    ['anime/21', 21],
    ['https://example.com/anime/details/21', 21],
  ])('%s -> %s', (input, id) => {
    expect(parseAnimeLink(input)).toBe(id);
  });

  it.each([
    'featherneko://anime/top',
    'featherneko://anime/details/abc',
    'featherneko://anime/0',
    'featherneko://oauth/anilist?code=1',
    'featherneko://vault/anime/21',
    '',
  ])('rejects %s', (input) => {
    expect(parseAnimeLink(input)).toBeNull();
  });
});

describe('rewriteIncomingPath', () => {
  it('rewrites the short alias to the details route', () => {
    expect(rewriteIncomingPath('featherneko://anime/21')).toBe('/anime/details/21');
    expect(rewriteIncomingPath('featherneko://anime/21/')).toBe('/anime/details/21');
    expect(rewriteIncomingPath('featherneko://anime/21?x=1')).toBe('/anime/details/21');
    expect(rewriteIncomingPath('/anime/21')).toBe('/anime/details/21');
  });

  it('leaves everything else untouched', () => {
    for (const p of [
      'featherneko://anime/details/21',
      'featherneko://oauth/anilist?code=abc&state=xyz',
      'featherneko://oauth/mal#token',
      'featherneko://anime/top',
      'featherneko://anime/genre/Action',
      'featherneko://vault/anime/21',
      '/anime/character/5',
      '/',
    ]) {
      expect(rewriteIncomingPath(p)).toBe(p);
    }
  });
});
