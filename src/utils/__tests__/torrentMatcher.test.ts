/**
 * Tests for Nyaa torrent episode matching and ranking.
 */

import type { TorrentResult } from '../nyaaSearch';
import {
  extractEpisodeHints,
  isLikelyRdBlockedRelease,
  rankTorrentsForEpisode,
} from '../torrentMatcher';

const HASH_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const HASH_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const HASH_C = 'cccccccccccccccccccccccccccccccccccccccc';
const HASH_D = 'dddddddddddddddddddddddddddddddddddddddd';

function makeTorrent(overrides: Partial<TorrentResult> & { title: string }): TorrentResult {
  const hash = overrides.hash ?? HASH_A;
  return {
    magnet: `magnet:?xt=urn:btih:${hash}`,
    hash,
    seeders: overrides.seeders ?? 10,
    leechers: overrides.leechers ?? 1,
    size: overrides.size ?? '500 MiB',
    date: overrides.date ?? '2024-01-01',
    provider: 'nyaa',
    ...overrides,
  };
}

describe('torrentMatcher', () => {
  describe('extractEpisodeHints', () => {
    it('extracts episode from S01E05 style titles', () => {
      expect(extractEpisodeHints('[SubsPlease] Show Name S01E05 (1080p)')).toEqual([5]);
    });

    it('extracts episode from dash-padded style (- 05)', () => {
      expect(extractEpisodeHints('[SubsPlease] Show Name - 05 (1080p)')).toEqual([5]);
    });

    it('extracts episode from Episode N style', () => {
      expect(extractEpisodeHints('Show Name Episode 5 [1080p]')).toEqual([5]);
    });

    it('deduplicates multiple hints for the same episode', () => {
      expect(extractEpisodeHints('Show S01E05 - Episode 5')).toEqual([5]);
    });
  });

  describe('rankTorrentsForEpisode', () => {
    it('prefers torrents that match the target episode', () => {
      const matching = makeTorrent({
        title: '[Group] Anime - 05 (1080p)',
        hash: HASH_A,
        seeders: 5,
      });
      const wrongEpisode = makeTorrent({
        title: '[Group] Anime - 06 (1080p)',
        hash: HASH_B,
        seeders: 50,
      });

      const ranked = rankTorrentsForEpisode([wrongEpisode, matching], 5);
      expect(ranked[0].hash).toBe(HASH_A);
    });

    it('filters torrents below minSeeders', () => {
      const lowSeeders = makeTorrent({
        title: '[Group] Anime - 05 (1080p)',
        hash: HASH_A,
        seeders: 0,
      });
      const enoughSeeders = makeTorrent({
        title: '[Group] Anime - 05 (1080p)',
        hash: HASH_B,
        seeders: 3,
      });

      const ranked = rankTorrentsForEpisode([lowSeeders, enoughSeeders], 5, { minSeeders: 2 });
      expect(ranked).toHaveLength(1);
      expect(ranked[0].hash).toBe(HASH_B);
    });

    it('ranks batch packs below single-episode torrents', () => {
      const batch = makeTorrent({
        title: '[Group] Anime Season 1 Batch (01-12) [1080p]',
        hash: HASH_A,
        seeders: 100,
      });
      const single = makeTorrent({
        title: '[Group] Anime - 05 (1080p)',
        hash: HASH_B,
        seeders: 5,
      });

      const ranked = rankTorrentsForEpisode([batch, single], 5);
      expect(ranked[0].hash).toBe(HASH_B);
      expect(ranked[1].hash).toBe(HASH_A);
    });

    it('deprioritizes releases likely blocked by Real-Debrid filename filter', () => {
      const webdl = makeTorrent({
        title: '[Erai-raws] Anime - 05 (1080p CR WEB-DL AVC)',
        hash: HASH_A,
        seeders: 50,
      });
      const subsplease = makeTorrent({
        title: '[SubsPlease] Anime - 05 (1080p)',
        hash: HASH_B,
        seeders: 5,
      });

      expect(isLikelyRdBlockedRelease(webdl.title)).toBe(true);
      expect(isLikelyRdBlockedRelease(subsplease.title)).toBe(false);

      const ranked = rankTorrentsForEpisode([webdl, subsplease], 5);
      expect(ranked[0].hash).toBe(HASH_B);
    });

    it('deprioritizes torrents with non-matching episode hints', () => {
      const noHints = makeTorrent({
        title: '[Group] Anime Movie Special [1080p]',
        hash: HASH_C,
        seeders: 20,
      });
      const wrongEpisode = makeTorrent({
        title: '[Group] Anime - 06 (1080p)',
        hash: HASH_D,
        seeders: 8,
      });
      const matching = makeTorrent({
        title: '[Group] Anime - 05 (1080p)',
        hash: HASH_A,
        seeders: 3,
      });

      const ranked = rankTorrentsForEpisode([noHints, wrongEpisode, matching], 5);
      expect(ranked[0].hash).toBe(HASH_A);
    });

    it('ranks Season 1 episode above higher-seeder S2 / 2nd Season release when targeting Season 1', () => {
      const s2 = makeTorrent({
        title: '[SubsPlease] Sousou no Frieren S2 - 01 (1080p)',
        hash: HASH_A,
        seeders: 450,
      });
      const s1 = makeTorrent({
        title: '[SubsPlease] Sousou no Frieren - 01 (1080p)',
        hash: HASH_B,
        seeders: 40,
      });

      const ranked = rankTorrentsForEpisode([s2, s1], 1, {
        targetTitles: ['Sousou no Frieren', "Frieren: Beyond Journey's End"],
      });
      expect(ranked[0].hash).toBe(HASH_B);
    });

    it('prefers matching Season 2 torrent when targeting a Season 2 title', () => {
      const s1 = makeTorrent({
        title: '[SubsPlease] Show - 01 (1080p)',
        hash: HASH_A,
        seeders: 120,
      });
      const s2 = makeTorrent({
        title: '[SubsPlease] Show S2 - 01 (1080p)',
        hash: HASH_B,
        seeders: 30,
      });

      const ranked = rankTorrentsForEpisode([s1, s2], 1, {
        targetTitles: ['Show 2nd Season'],
      });
      expect(ranked[0].hash).toBe(HASH_B);
    });
  });
});
