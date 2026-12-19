/**
 * Tests for multi-provider torrent parsers, catalog completeness, and hash helpers.
 */

import { base32HashToHex, extractHashFromMagnet } from '../torrent/hash';
import { getTorrentProviderSearch, TORRENT_PROVIDER_CATALOG } from '../torrent/providers';
import { parseAniDexHtml } from '../torrent/providers/anidex';
import { parseEztvHtml, parseEztvJson } from '../torrent/providers/eztv';
import { parseKickassHtml } from '../torrent/providers/kickass';
import { parseLimeTorrentsHtml, parseLimeTorrentsRss } from '../torrent/providers/limetorrents';
import { parseMagnetDlHtml } from '../torrent/providers/magnetdl';
import { parseRuTrackerHtml } from '../torrent/providers/rutracker';
import { parseSubsPleaseJson } from '../torrent/providers/subsplease';
import { parseTokyoToshoHtml } from '../torrent/providers/tokyotosho';
import { parseTorrentGalaxyHtml } from '../torrent/providers/torrentgalaxy';
import { detectTorrentQuality, rankTorrentsForEpisode } from '../torrentMatcher';
import type { TorrentResult } from '../torrent/types';

const HASH = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

describe('torrent providers', () => {
  describe('catalog completeness', () => {
    it('wires up every provider listed in TORRENT_PROVIDER_CATALOG', () => {
      expect(TORRENT_PROVIDER_CATALOG.length).toBeGreaterThanOrEqual(12);
      for (const meta of TORRENT_PROVIDER_CATALOG) {
        expect(meta.implemented).toBe(true);
        expect(typeof getTorrentProviderSearch(meta.id)).toBe('function');
      }
    });
  });

  describe('hash helpers', () => {
    it('extracts hex hash from magnet', () => {
      expect(extractHashFromMagnet(`magnet:?xt=urn:btih:${HASH}`)).toBe(HASH);
    });

    it('decodes base32 hash from magnet', () => {
      const hex = base32HashToHex('XQSSGH3FPUIV4YPGRUHBETJ76XWBAH3J');
      expect(hex).toMatch(/^[a-f0-9]{40}$/);
      expect(extractHashFromMagnet('magnet:?xt=urn:btih:XQSSGH3FPUIV4YPGRUHBETJ76XWBAH3J')).toBe(hex);
    });
  });

  describe('parseTokyoToshoHtml', () => {
    it('parses magnet rows from Tokyo Toshokan HTML', () => {
      const html = `<table class="listing">
<tr class="grouping">
<td><a href="details.php?id=1">[SubsPlease] Anime - 05</a></td>
<td><a href="magnet:?xt=urn:btih:${HASH}">M</a></td>
<td class="desc-bot">Submitter: test | Size: 500 MiB | Date: 2024-01-01</td>
</tr></table>`;
      const results = parseTokyoToshoHtml(html);
      expect(results).toHaveLength(1);
      expect(results[0].title).toBe('[SubsPlease] Anime - 05');
      expect(results[0].hash).toBe(HASH);
      expect(results[0].provider).toBe('tokyotosho');
    });
  });

  describe('parseSubsPleaseJson', () => {
    it('parses SubsPlease search JSON results', () => {
      const payload = {
        'Frieren - 05': {
          show: 'Frieren',
          episode: '05',
          release_date: '2024-02-01',
          downloads: [
            { res: '1080', magnet: `magnet:?xt=urn:btih:${HASH}&dn=Frieren` },
          ],
        },
      };
      const results = parseSubsPleaseJson(payload);
      expect(results).toHaveLength(1);
      expect(results[0].title).toBe('[SubsPlease] Frieren - 05 (1080p)');
      expect(results[0].hash).toBe(HASH);
      expect(results[0].provider).toBe('subsplease');
    });
  });

  describe('parseAniDexHtml', () => {
    it('parses AniDex table rows', () => {
      const html = `<table><tbody><tr>
        <td>Cat</td>
        <td><a class="torrent" href="/torrent/123"><span>[Group] Show - 05</span></a></td>
        <td><a href="magnet:?xt=urn:btih:${HASH}">M</a></td>
        <td>450 MiB</td>
        <td>2024-01-01</td>
        <td class="text-success">25</td>
        <td class="text-danger">3</td>
      </tr></tbody></table>`;
      const results = parseAniDexHtml(html);
      expect(results).toHaveLength(1);
      expect(results[0].title).toBe('[Group] Show - 05');
      expect(results[0].seeders).toBe(25);
      expect(results[0].leechers).toBe(3);
      expect(results[0].provider).toBe('anidex');
    });
  });

  describe('LimeTorrents parsers', () => {
    it('parses HTML table with itorrents infohash', () => {
      const html = `<table class="table2"><tr>
        <td class="tdleft"><div class="tt-name"><a href="http://itorrents.org/torrent/${HASH.toUpperCase()}.torrent">DL</a><a href="/Show-Ep-05-torrent-123.html">Show Ep 05 1080p</a></div></td>
        <td class="tdnormal">2 days ago</td>
        <td class="tdnormal">650 MB</td>
        <td class="tdseed">18</td>
        <td class="tdleech">2</td>
      </tr></table>`;
      const results = parseLimeTorrentsHtml(html);
      expect(results).toHaveLength(1);
      expect(results[0].title).toBe('Show Ep 05 1080p');
      expect(results[0].hash).toBe(HASH);
      expect(results[0].seeders).toBe(18);
      expect(results[0].size).toBe('650 MB');
      expect(results[0].provider).toBe('limetorrents');
    });

    it('parses RSS items', () => {
      const xml = `<rss><channel><item>
        <title>Show Ep 05 1080p</title>
        <description>Seeds: 12, Leechers: 4, Size: 500 MB</description>
        <enclosure url="https://itorrents.org/torrent/${HASH.toUpperCase()}.torrent" type="application/x-bittorrent" />
      </item></channel></rss>`;
      const results = parseLimeTorrentsRss(xml);
      expect(results).toHaveLength(1);
      expect(results[0].hash).toBe(HASH);
      expect(results[0].seeders).toBe(12);
      expect(results[0].leechers).toBe(4);
    });
  });

  describe('parseTorrentGalaxyHtml', () => {
    it('parses tgxtablerow blocks', () => {
      const html = `<div class="tgxtablerow txdark">
        <div class="tgxtablecell"><a href="/torrent/1/Test" class="txlight"><b>Anime - 05 [1080p]</b></a></div>
        <div class="tgxtablecell"><a href="magnet:?xt=urn:btih:${HASH}">Magnet</a></div>
        <div class="tgxtablecell"><span class="badge txlight">1.2 GB</span></div>
        <div class="tgxtablecell"><span style="color: green;">44</span>/<span style="color: red;">6</span></div>
      </div>`;
      const results = parseTorrentGalaxyHtml(html);
      expect(results).toHaveLength(1);
      expect(results[0].title).toBe('Anime - 05 [1080p]');
      expect(results[0].seeders).toBe(44);
      expect(results[0].leechers).toBe(6);
      expect(results[0].size).toBe('1.2 GB');
      expect(results[0].provider).toBe('torrentgalaxy');
    });
  });

  describe('EZTV parsers', () => {
    it('parses HTML hover rows', () => {
      const html = `<table class="forum_header_border">
        <tr name="hover" class="forum_header_border">
          <td><a class="epinfo" href="/ep/1">Anime S01E05 1080p</a></td>
          <td><a class="magnet" href="magnet:?xt=urn:btih:${HASH}">M</a></td>
          <td>420 MB</td>
          <td>1 day ago</td>
          <td>31</td>
        </tr>
      </table>`;
      const results = parseEztvHtml(html);
      expect(results).toHaveLength(1);
      expect(results[0].title).toBe('Anime S01E05 1080p');
      expect(results[0].seeders).toBe(31);
      expect(results[0].size).toBe('420 MB');
      expect(results[0].provider).toBe('eztv');
    });

    it('filters JSON API results by query tokens', () => {
      const payload = {
        torrents: [
          { title: 'Frieren S01E05 1080p', hash: HASH, seeds: 50, peers: 5, size_bytes: '524288000' },
          { title: 'Other Show S01E01', hash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', seeds: 10 },
        ],
      };
      const results = parseEztvJson(payload, 'frieren s01e05');
      expect(results).toHaveLength(1);
      expect(results[0].hash).toBe(HASH);
      expect(results[0].size).toBe('500 MiB');
    });
  });

  describe('parseKickassHtml', () => {
    it('parses odd/even search rows', () => {
      const html = `<table><tr class="odd">
        <td><a class="cellMainLink" href="/anime-05-t1.html">Anime - 05 (720p)</a>
        <a href="magnet:?xt=urn:btih:${HASH}">M</a></td>
        <td class="nobr">350 MB</td>
        <td class="green">15</td>
        <td class="red">2</td>
      </tr></table>`;
      const results = parseKickassHtml(html);
      expect(results).toHaveLength(1);
      expect(results[0].title).toBe('Anime - 05 (720p)');
      expect(results[0].seeders).toBe(15);
      expect(results[0].leechers).toBe(2);
      expect(results[0].provider).toBe('kickass');
    });
  });

  describe('parseMagnetDlHtml', () => {
    it('parses download table rows', () => {
      const html = `<table class="download"><tbody><tr>
        <td><a href="magnet:?xt=urn:btih:${HASH}">M</a></td>
        <td class="n"><a href="/file/1">Anime - 05 (1080p)</a></td>
        <td>2 days ago</td>
        <td>700 MB</td>
        <td class="s">22</td>
        <td class="l">4</td>
      </tr></tbody></table>`;
      const results = parseMagnetDlHtml(html);
      expect(results).toHaveLength(1);
      expect(results[0].title).toBe('Anime - 05 (1080p)');
      expect(results[0].seeders).toBe(22);
      expect(results[0].leechers).toBe(4);
      expect(results[0].size).toBe('700 MB');
      expect(results[0].provider).toBe('magnetdl');
    });
  });

  describe('parseRuTrackerHtml', () => {
    it('parses tCenter rows when magnet or data-hash is present', () => {
      const html = `<table><tbody><tr class="tCenter">
        <td><a class="tLink" href="viewtopic.php?t=123">Anime - 05 [1080p]</a></td>
        <td><a href="magnet:?xt=urn:btih:${HASH}">M</a></td>
        <td><u>1.1 GB</u></td>
        <td><b class="seedmed">88</b></td>
        <td class="leechmed">7</td>
      </tr></tbody></table>`;
      const results = parseRuTrackerHtml(html);
      expect(results).toHaveLength(1);
      expect(results[0].title).toBe('Anime - 05 [1080p]');
      expect(results[0].seeders).toBe(88);
      expect(results[0].leechers).toBe(7);
      expect(results[0].provider).toBe('rutracker');
    });
  });

  describe('quality ranking', () => {
    it('detects quality from title', () => {
      expect(detectTorrentQuality('[Group] Show - 05 (1080p)')).toBe('1080p');
      expect(detectTorrentQuality('[Group] Show - 05 (2160p)')).toBe('2160p');
    });

    it('prefers matching quality when filter is set', () => {
      const hd: TorrentResult = {
        title: '[Group] Anime - 05 (1080p)',
        magnet: `magnet:?xt=urn:btih:${HASH}`,
        hash: HASH,
        seeders: 5,
        leechers: 0,
        size: '500 MiB',
        date: '',
        provider: 'nyaa',
      };
      const sd: TorrentResult = {
        ...hd,
        hash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        title: '[Group] Anime - 05 (480p)',
        seeders: 50,
      };

      const ranked = rankTorrentsForEpisode([sd, hd], 5, { qualityFilter: '1080p' });
      expect(ranked[0].title).toContain('1080p');
    });

    it('excludes batch packs when excludeBatch is enabled', () => {
      const batch: TorrentResult = {
        title: '[Group] Anime Season 1 Batch (01-12) [1080p]',
        magnet: `magnet:?xt=urn:btih:${HASH}`,
        hash: HASH,
        seeders: 100,
        leechers: 0,
        size: '10 GiB',
        date: '',
        provider: 'nyaa',
      };
      const single: TorrentResult = {
        ...batch,
        hash: 'cccccccccccccccccccccccccccccccccccccccc',
        title: '[Group] Anime - 05 (1080p)',
        seeders: 3,
      };

      const ranked = rankTorrentsForEpisode([batch, single], 5, { excludeBatch: true });
      expect(ranked).toHaveLength(1);
      expect(ranked[0].title).toContain('- 05');
    });
  });
});
