/**
 * Tests for Nyaa HTML parsing and anime search query builders.
 */

import {
  buildAnimeSearchQueries,
  buildAnimeSearchQuery,
  parseNyaaHtml,
} from '../nyaaSearch';

const HASH_ONE = '1111111111111111111111111111111111111111';
const HASH_TWO = '2222222222222222222222222222222222222222';

function nyaaRowFixtureLegacy(opts: {
  className: string;
  title: string;
  hash: string;
  seeders: number;
  leechers: number;
  size: string;
  date: string;
  viewId: number;
}): string {
  const magnet = `magnet:?xt=urn:btih:${opts.hash}&amp;dn=${encodeURIComponent(opts.title)}`;
  return `<tr class="${opts.className}">
  <td class="torrent-title">
    <a href="/view/${opts.viewId}" title="${opts.title}">${opts.title}</a>
  </td>
  <td class="text-center">${opts.size}</td>
  <td class="text-success">${opts.seeders}</td>
  <td class="text-danger">${opts.leechers}</td>
  <td data-timestamp="1704067200">${opts.date}</td>
  <td><a href="${magnet}"><i class="fa fa-magnet"></i></a></td>
</tr>`;
}

function nyaaRowFixtureCurrent(opts: {
  className: string;
  title: string;
  hash: string;
  seeders: number;
  leechers: number;
  downloads: number;
  size: string;
  date: string;
  viewId: number;
}): string {
  const magnet = `magnet:?xt=urn:btih:${opts.hash}&amp;dn=${encodeURIComponent(opts.title)}`;
  return `<tr class="${opts.className}">
  <td><a href="/?c=1_2" title="Anime - English-translated"><img alt="cat"></a></td>
  <td colspan="2">
    <a href="/view/${opts.viewId}#comments" class="comments"><i class="fa fa-comments-o"></i>0</a>
    <a href="/view/${opts.viewId}" title="${opts.title}">${opts.title}</a>
  </td>
  <td class="text-center">
    <a href="/download/${opts.viewId}.torrent"><i class="fa fa-download"></i></a>
    <a href="${magnet}"><i class="fa fa-magnet"></i></a>
  </td>
  <td class="text-center">${opts.size}</td>
  <td class="text-center" data-timestamp="1704067200">${opts.date}</td>
  <td class="text-center">${opts.seeders}</td>
  <td class="text-center">${opts.leechers}</td>
  <td class="text-center">${opts.downloads}</td>
</tr>`;
}

const MINIMAL_NYAA_HTML = `<!DOCTYPE html>
<html><body><table class="torrent-list">
<tbody>
${nyaaRowFixtureLegacy({
  className: 'success',
  title: '[SubsPlease] Demo Anime - 05 (1080p) [ABC12345]',
  hash: HASH_ONE,
  seeders: 42,
  leechers: 3,
  size: '512.5 MiB',
  date: '2024-01-01',
  viewId: 1001,
})}
${nyaaRowFixtureLegacy({
  className: 'danger',
  title: '[Erai-raws] Demo Anime - 06 (1080p)',
  hash: HASH_TWO,
  seeders: 0,
  leechers: 12,
  size: '498 MiB',
  date: '2024-01-02',
  viewId: 1002,
})}
</tbody></table></body></html>`;

describe('nyaaSearch', () => {
  describe('parseNyaaHtml', () => {
    it('parses torrent rows from minimal Nyaa HTML', () => {
      const results = parseNyaaHtml(MINIMAL_NYAA_HTML);

      expect(results).toHaveLength(2);

      expect(results[0]).toEqual({
        title: '[SubsPlease] Demo Anime - 05 (1080p) [ABC12345]',
        magnet: `magnet:?xt=urn:btih:${HASH_ONE}&dn=${encodeURIComponent('[SubsPlease] Demo Anime - 05 (1080p) [ABC12345]')}`,
        hash: HASH_ONE,
        seeders: 42,
        leechers: 3,
        size: '512.5 MiB',
        date: '2024-01-01',
        provider: 'nyaa',
      });

      expect(results[1].hash).toBe(HASH_TWO);
      expect(results[1].seeders).toBe(0);
      expect(results[1].leechers).toBe(12);
    });

    it('returns an empty array when no valid rows are present', () => {
      expect(parseNyaaHtml('<html><body><table></table></body></html>')).toEqual([]);
    });

    it('parses current nyaa.si table layout (2025+)', () => {
      const html = `<table><tbody>${nyaaRowFixtureCurrent({
        className: 'success',
        title: '[Erai-raws] One Piece - 01 [1080p]',
        hash: HASH_ONE,
        seeders: 32,
        leechers: 0,
        downloads: 3219,
        size: '1.4 GiB',
        date: '2025-09-22 09:36',
        viewId: 2022815,
      })}</tbody></table>`;

      const results = parseNyaaHtml(html);
      expect(results).toHaveLength(1);
      expect(results[0].title).toBe('[Erai-raws] One Piece - 01 [1080p]');
      expect(results[0].seeders).toBe(32);
      expect(results[0].leechers).toBe(0);
      expect(results[0].size).toBe('1.4 GiB');
    });
  });

  describe('buildAnimeSearchQuery', () => {
    it('builds a padded episode query from title and episode number', () => {
      expect(buildAnimeSearchQuery('Frieren', 5)).toBe('Frieren - 05');
    });

    it('appends dub suffix when requested', () => {
      expect(buildAnimeSearchQuery('Frieren', 5, { dub: true })).toBe('Frieren - 05 dub');
    });

    it('returns empty string for blank titles', () => {
      expect(buildAnimeSearchQuery('   ', 5)).toBe('');
    });
  });

  describe('buildAnimeSearchQueries', () => {
    it('builds unique queries from romaji and english titles', () => {
      const queries = buildAnimeSearchQueries('Sousou no Frieren', 'Frieren: Beyond Journey\'s End', 5);

      expect(queries).toContain('Sousou no Frieren - 05');
      expect(queries).toContain('Frieren: Beyond Journey\'s End - 05');
      expect(queries).toContain('Sousou no Frieren S01E05');
      expect(queries).toContain('Frieren: Beyond Journey\'s End S01E05');
      expect(queries).toContain('Sousou no Frieren 05');
      expect(queries).toContain('Sousou no Frieren 005');
    });

    it('deduplicates when romaji and english titles are the same', () => {
      const queries = buildAnimeSearchQueries('Frieren', 'Frieren', 3);
      const unique = new Set(queries);
      expect(queries.length).toBe(unique.size);
      expect(queries).toContain('Frieren - 03');
      expect(queries).toContain('Frieren S01E03');
    });

    it('includes dub suffix across all variants when requested', () => {
      const queries = buildAnimeSearchQueries('Frieren', null, 7, { dub: true });
      expect(queries.every((q) => q.endsWith(' dub'))).toBe(true);
    });
  });
});
