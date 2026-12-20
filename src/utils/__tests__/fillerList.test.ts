import * as fs from 'fs';
import * as path from 'path';

const mockRequest = jest.fn();
const mockAniZip = jest.fn();
jest.mock('@/utils/direct/http', () => ({
  directRequestFull: (url: string, opts: unknown) => mockRequest(url, opts),
}));
jest.mock('@/utils/direct/match', () => ({
  fetchAniZipMappings: (id: number) => mockAniZip(id),
}));
jest.mock('@/cache/net/sourceRequest', () => ({
  runSourceRequest: (_opts: unknown, exec: () => Promise<unknown>) => exec(),
}));
/** Minimal cache: passes the previous value to the fetcher, serves it when the fetch fails. */
const mockStore = new Map<string, unknown>();
jest.mock('@/cache/query/cachedQuery', () => ({
  cachedQuery: async (
    _ns: string,
    key: string,
    fetcher: (prev?: { data: unknown }) => Promise<{ data: unknown }>
  ) => {
    const prev = mockStore.get(key);
    try {
      const r = await fetcher(prev ? { data: prev } : undefined);
      mockStore.set(key, r.data);
      return r.data;
    } catch (e) {
      if (prev) return prev;
      throw e;
    }
  },
}));

import {
  buildKinds,
  candidateSlugs,
  countFiller,
  episodeNeighbors,
  getFillerGuide,
  isFillerLookupWorthwhile,
  kindAt,
  nextNonFillerEpisode,
  parseFillerListPage,
  prevNonFillerEpisode,
  resetFillerGuideMemoryForTests,
  skipFillerFrom,
  slugifyTitle,
  verifyRows,
  type FillerAnimeInput,
} from '../fillerList';
import { buildWatchCta, firstUnwatchedEpisode } from '../animeUi';
import { DEFAULT_PLAYBACK_PREFS, mergePlaybackPrefs } from '../playbackPrefs';
import type { AniZipMappingData } from '../direct/types';

const html = fs.readFileSync(path.join(__dirname, 'fixtures/afl-detective-conan.html'), 'utf8');
const rows = parseFillerListPage(html);
const kinds = buildKinds(rows);

/** ani.zip episodes with the same air dates as the fixture (as for the real series). */
const anizipFromRows = (shiftDays = 0): AniZipMappingData => ({
  titles: { en: 'Case Closed', 'x-jat': 'Conan', it: 'Detective Conan', pt: 'Detective Conan' },
  mappings: { animeplanet_id: 'detective-conan' },
  episodes: Object.fromEntries(
    rows.map((r) => {
      const d = new Date(Date.parse(`${r.date}T00:00:00Z`) + shiftDays * 86400000).toISOString().slice(0, 10);
      return [String(r.number), { airdate: d }];
    })
  ),
});

const conan: FillerAnimeInput = {
  id: 235,
  idMal: 235,
  title: { english: 'Case Closed', romaji: 'Meitantei Conan' },
  episodes: null,
  status: 'RELEASING',
  format: 'TV',
  startDate: { year: 1996, month: 1, day: 8 },
};

describe('parseFillerListPage / kinds', () => {
  it('parses number, kind and date for every row, including mixed canon/filler', () => {
    expect(rows).toHaveLength(32);
    expect(rows[0]).toEqual({ number: 1, code: 'c', date: '1996-01-08' });
    expect(rows[5]).toEqual({ number: 6, code: 'f', date: '1996-02-12' });
    expect(rows[31]).toEqual({ number: 32, code: 'm', date: '1996-08-26' });
    expect(kinds).toBe('cccccfcccccccfccfcfcfccfffccffcm');
    expect(parseFillerListPage('<html>nothing</html>')).toEqual([]);
    expect(parseFillerListPage(undefined as unknown as string)).toEqual([]);
  });

  it('maps kinds and counts filler', () => {
    expect(kindAt(kinds, 1)).toBe('canon');
    expect(kindAt(kinds, 6)).toBe('filler');
    expect(kindAt(kinds, 32)).toBe('mixed');
    expect(kindAt(kinds, 33)).toBeNull();
    expect(kindAt('ca-', 2)).toBe('anime-canon');
    expect(kindAt('ca-', 3)).toBeNull();
    expect(countFiller(kinds)).toBe(10);
    expect(countFiller(kinds, 21, 30)).toBe(6);
    expect(countFiller(null)).toBe(0);
  });

  it('fills gaps in the numbering with unknown', () => {
    expect(buildKinds([{ number: 3, code: 'f', date: null }])).toBe('--f');
  });
});

describe('next non-filler episode', () => {
  it('skips runs of filler, keeps mixed, treats past-the-guide as canon', () => {
    expect(nextNonFillerEpisode(kinds, 5)).toBe(7);
    expect(nextNonFillerEpisode(kinds, 23)).toBe(27);
    expect(nextNonFillerEpisode(kinds, 28)).toBe(31);
    expect(nextNonFillerEpisode(kinds, 31)).toBe(32); // mixed
    expect(nextNonFillerEpisode(kinds, 32)).toBe(33); // beyond the guide
    expect(nextNonFillerEpisode(null, 4)).toBe(5);
  });

  it('respects the series total', () => {
    expect(nextNonFillerEpisode('ccff', 2, 4)).toBeNull();
    expect(nextNonFillerEpisode('ccff', 2, 5)).toBe(5);
  });

  it('prevNonFillerEpisode mirrors next: skips filler runs, keeps mixed, null at the start', () => {
    expect(prevNonFillerEpisode(kinds, 7)).toBe(5);
    expect(prevNonFillerEpisode(kinds, 27)).toBe(23);
    expect(prevNonFillerEpisode(kinds, 31)).toBe(28);
    expect(prevNonFillerEpisode(kinds, 32)).toBe(31); // mixed
    expect(prevNonFillerEpisode(kinds, 33)).toBe(32); // from beyond the guide
    expect(prevNonFillerEpisode(null, 4)).toBe(3);
    expect(prevNonFillerEpisode(kinds, 1)).toBeNull();
    expect(prevNonFillerEpisode('ffc', 3)).toBeNull(); // everything before is filler
  });

  it('episodeNeighbors: plain numbering, series end, filler skipping', () => {
    expect(episodeNeighbors(1, 12)).toEqual({ prev: null, next: 2 });
    expect(episodeNeighbors(5, 12)).toEqual({ prev: 4, next: 6 });
    expect(episodeNeighbors(12, 12)).toEqual({ prev: 11, next: null });
    // Unknown total (airing / unknown length): Next stays open.
    expect(episodeNeighbors(30, null)).toEqual({ prev: 29, next: 31 });
    expect(episodeNeighbors(30, 0)).toEqual({ prev: 29, next: 31 });
    // Skip filler on: both directions jump over pure filler.
    expect(episodeNeighbors(27, null, kinds)).toEqual({ prev: 23, next: 28 });
    expect(episodeNeighbors(2, 4, 'ccff')).toEqual({ prev: 1, next: null });
    expect(episodeNeighbors(3, 3, 'fcc')).toEqual({ prev: 2, next: null });
    expect(episodeNeighbors(2, 3, 'fcc')).toEqual({ prev: null, next: 3 });
    // Single-episode entry (movie) and invalid input: no neighbours.
    expect(episodeNeighbors(1, 1)).toEqual({ prev: null, next: null });
    expect(episodeNeighbors(0, 12)).toEqual({ prev: null, next: null });
    expect(episodeNeighbors(NaN, 12)).toEqual({ prev: null, next: null });
  });

  it('skipFillerFrom keeps a canon start, moves a filler start', () => {
    expect(skipFillerFrom(kinds, 7)).toBe(7);
    expect(skipFillerFrom(kinds, 24)).toBe(27);
  });
});

describe('slug candidates + verification', () => {
  it('slugifies titles like AFL does', () => {
    expect(slugifyTitle('Detective Conan')).toBe('detective-conan');
    expect(slugifyTitle('Bleach: Thousand-Year Blood War')).toBe('bleach-thousand-year-blood-war');
    expect(slugifyTitle("JoJo's Bizarre Adventure")).toBe('jojos-bizarre-adventure');
    expect(slugifyTitle('Pokémon')).toBe('pokemon');
  });

  it('prefers the anime-planet slug, then AniList and ani.zip titles, capped and deduped', () => {
    const c = candidateSlugs(conan, anizipFromRows());
    expect(c[0]).toBe('detective-conan');
    expect(c).toEqual(['detective-conan', 'case-closed', 'meitantei-conan', 'conan']);
    // Without anime-planet, the ani.zip localized title still reaches "detective-conan".
    const noAp = { ...anizipFromRows(), mappings: {} };
    expect(candidateSlugs({ ...conan, synonyms: [] }, noAp)).toContain('conan');
    expect(candidateSlugs({ ...conan, title: { english: 'Case Closed' } }, { titles: { it: 'Detective Conan' } })).toEqual([
      'case-closed',
      'detective-conan',
    ]);
  });

  it('accepts matching air dates (small slips allowed), rejects another show', () => {
    expect(verifyRows(rows, conan, anizipFromRows())).toBe(true);
    expect(verifyRows(rows, conan, anizipFromRows(3))).toBe(true);
    expect(verifyRows(rows, conan, anizipFromRows(400))).toBe(false);
  });

  it('falls back to episode 1 vs AniList start date without ani.zip dates', () => {
    expect(verifyRows(rows, conan, null)).toBe(true);
    expect(verifyRows(rows, { ...conan, startDate: { year: 2004, month: 10 } }, null)).toBe(false);
    expect(verifyRows(rows, { ...conan, startDate: null }, null)).toBe(false);
    expect(verifyRows([], conan, anizipFromRows())).toBe(false);
  });

  it('only looks up long TV series', () => {
    expect(isFillerLookupWorthwhile(conan)).toBe(true);
    expect(isFillerLookupWorthwhile({ ...conan, episodes: 12, status: 'FINISHED' })).toBe(false);
    expect(isFillerLookupWorthwhile({ ...conan, episodes: 220, status: 'FINISHED' })).toBe(true);
    expect(isFillerLookupWorthwhile({ ...conan, format: 'MOVIE' })).toBe(false);
    expect(isFillerLookupWorthwhile({ ...conan, episodes: null, status: 'FINISHED' })).toBe(false);
    expect(isFillerLookupWorthwhile({ ...conan, id: null })).toBe(false);
  });

  it('skips ordinary seasonal airing shows (no request for them)', () => {
    const seasonal = { ...conan, startDate: { year: 2026, month: 10 } };
    expect(isFillerLookupWorthwhile(seasonal, 2026)).toBe(false);
    expect(isFillerLookupWorthwhile({ ...seasonal, nextAiringEpisode: { episode: 11 } }, 2026)).toBe(false);
    expect(isFillerLookupWorthwhile({ ...seasonal, nextAiringEpisode: { episode: 40 } }, 2026)).toBe(true);
    expect(isFillerLookupWorthwhile({ ...conan, nextAiringEpisode: { episode: 1230 } }, 2026)).toBe(true);
    expect(isFillerLookupWorthwhile({ ...conan, nextAiringEpisode: { episode: 5 } }, 2026)).toBe(false);
    expect(isFillerLookupWorthwhile(conan, 2026)).toBe(true); // started 1996, no airing info
  });
});

describe('getFillerGuide', () => {
  beforeEach(() => {
    resetFillerGuideMemoryForTests();
    mockStore.clear();
    mockRequest.mockReset();
    mockAniZip.mockReset();
  });

  it('tries candidates until one verifies, skipping 404s and wrong shows', async () => {
    mockAniZip.mockResolvedValue({ ...anizipFromRows(), mappings: {} });
    const wrongShow = html.replace(/1996-/g, '2010-');
    mockRequest.mockImplementation(async (url: string) => {
      if (url.endsWith('/case-closed')) return { status: 404, text: '' };
      if (url.endsWith('/meitantei-conan')) return { status: 200, text: wrongShow };
      if (url.endsWith('/conan')) return { status: 200, text: html };
      return { status: 404, text: '' };
    });
    const g = await getFillerGuide(conan);
    expect(g).toEqual({ slug: 'conan', kinds });
    expect(mockRequest.mock.calls.map((c) => c[0])).toEqual([
      'https://www.animefillerlist.com/shows/case-closed',
      'https://www.animefillerlist.com/shows/meitantei-conan',
      'https://www.animefillerlist.com/shows/conan',
    ]);
    // Memoized: no further requests.
    await getFillerGuide(conan);
    expect(mockRequest).toHaveBeenCalledTimes(3);
  });

  it('records "no guide" when nothing verifies and never fetches for short shows', async () => {
    mockAniZip.mockResolvedValue(null);
    mockRequest.mockResolvedValue({ status: 404, text: '' });
    expect(await getFillerGuide(conan)).toEqual({ slug: null, kinds: '' });
    expect(await getFillerGuide({ ...conan, id: 1, episodes: 12, status: 'FINISHED' })).toBeNull();
    expect(mockRequest).toHaveBeenCalledTimes(2); // case-closed, meitantei-conan
  });

  it('a page without an episode table never becomes a "no guide" entry or replaces a good one', async () => {
    mockAniZip.mockResolvedValue(anizipFromRows());
    const challenge = '<html><title>Just a moment...</title></html>';
    // Fresh: junk -> unknown (null), nothing cached.
    mockRequest.mockResolvedValue({ status: 200, text: challenge });
    expect(await getFillerGuide(conan)).toBeNull();
    expect(mockStore.size).toBe(0);
    // Good guide cached, then a revalidation (new session) hits junk: the old guide stays.
    mockRequest.mockResolvedValue({ status: 200, text: html });
    expect(await getFillerGuide(conan)).toEqual({ slug: 'detective-conan', kinds });
    resetFillerGuideMemoryForTests();
    mockRequest.mockReset();
    mockRequest.mockResolvedValue({ status: 200, text: challenge });
    expect(await getFillerGuide(conan)).toEqual({ slug: 'detective-conan', kinds });
    expect(mockRequest.mock.calls.map((c) => c[0])).toEqual(['https://www.animefillerlist.com/shows/detective-conan']);
  });

  it('never throws when the source errors', async () => {
    mockAniZip.mockResolvedValue(anizipFromRows());
    mockRequest.mockResolvedValue({ status: 503, text: '' });
    expect(await getFillerGuide(conan)).toBeNull();
  });
});

describe('watch CTA / up next with filler skipping', () => {
  const skip = (n: number) => kinds[n - 1] === 'f';

  it('"Watch next" jumps past filler only when asked', () => {
    // Ep 23 completed: the resume info already points at Ep 24.
    const done23 = { episodeNumber: 24, isCompleted: true };
    expect(buildWatchCta(done23, null).episodeNumber).toBe(24);
    expect(buildWatchCta(done23, null, skip)).toMatchObject({ episodeNumber: 27, label: 'Watch next: Ep 27' });
    // Resume of a filler the user chose stays a resume.
    expect(buildWatchCta({ episodeNumber: 24, seconds: 100 }, null, skip).episodeNumber).toBe(24);
    // Only filler left -> rewatch.
    expect(buildWatchCta({ episodeNumber: 3, isCompleted: true }, 4, (n) => n > 2).kind).toBe('rewatch');
  });

  it('first unwatched ignores skipped episodes', () => {
    const watched = new Set([1, 2, 3, 4, 5]);
    expect(firstUnwatchedEpisode(watched, 30)).toBe(6);
    expect(firstUnwatchedEpisode(watched, 30, skip)).toBe(7);
  });

  it('skipFiller pref defaults off and merges', () => {
    expect(DEFAULT_PLAYBACK_PREFS.skipFiller).toBe(false);
    expect(mergePlaybackPrefs({ skipFiller: true }).skipFiller).toBe(true);
    expect(mergePlaybackPrefs({ skipFiller: 'yes' as unknown as boolean }).skipFiller).toBe(false);
  });
});
