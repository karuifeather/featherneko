/**
 * Tests for Real-Debrid client helpers (no HTTP).
 */

import { buildMagnetFromHash, pickBestVideoFile, type RDTorrentFile } from '../realDebridClient';

function makeFile(
  overrides: Partial<RDTorrentFile> & Pick<RDTorrentFile, 'path' | 'bytes'>
): RDTorrentFile {
  return {
    id: overrides.id ?? 1,
    path: overrides.path,
    bytes: overrides.bytes,
    selected: overrides.selected ?? 0,
  };
}

describe('realDebridClient', () => {
  describe('pickBestVideoFile', () => {
    it('prefers mp4/mkv over other video extensions', () => {
      const avi = makeFile({ id: 1, path: 'Show/episode.avi', bytes: 2_000_000_000 });
      const mp4 = makeFile({ id: 2, path: 'Show/episode.mp4', bytes: 500_000_000 });

      const best = pickBestVideoFile([avi, mp4]);
      expect(best?.path).toBe('Show/episode.mp4');
    });

    it('prefers mp4 over larger mkv files', () => {
      const largeMkv = makeFile({ id: 1, path: 'Show/large.mkv', bytes: 900_000_000 });
      const smallMp4 = makeFile({ id: 2, path: 'Show/small.mp4', bytes: 100_000_000 });

      const best = pickBestVideoFile([largeMkv, smallMp4]);
      expect(best?.path).toBe('Show/small.mp4');
    });

    it('picks the largest mp4 when multiple mp4 files exist', () => {
      const smallMp4 = makeFile({ id: 1, path: 'Show/small.mp4', bytes: 100_000_000 });
      const largeMp4 = makeFile({ id: 2, path: 'Show/large.mp4', bytes: 900_000_000 });
      const mediumMp4 = makeFile({ id: 3, path: 'Show/medium.mp4', bytes: 500_000_000 });

      const best = pickBestVideoFile([smallMp4, largeMp4, mediumMp4]);
      expect(best?.path).toBe('Show/large.mp4');
      expect(best?.bytes).toBe(900_000_000);
    });

    it('picks the largest mkv when no mp4 files exist', () => {
      const smallMkv = makeFile({ id: 1, path: 'Show/small.mkv', bytes: 100_000_000 });
      const largeMkv = makeFile({ id: 2, path: 'Show/large.mkv', bytes: 900_000_000 });

      const best = pickBestVideoFile([smallMkv, largeMkv]);
      expect(best?.path).toBe('Show/large.mkv');
    });

    it('returns null when no video files are present', () => {
      const subtitle = makeFile({ id: 1, path: 'subs/english.ass', bytes: 12_000 });
      expect(pickBestVideoFile([subtitle])).toBeNull();
    });

    it('returns null for an empty file list', () => {
      expect(pickBestVideoFile([])).toBeNull();
    });
  });

  describe('buildMagnetFromHash', () => {
    const hash = 'ABCDEF0123456789abcdef0123456789abcdef01';

    it('builds a magnet URI from a hash', () => {
      expect(buildMagnetFromHash(hash)).toBe(
        'magnet:?xt=urn:btih:abcdef0123456789abcdef0123456789abcdef01'
      );
    });

    it('includes an encoded display name when provided', () => {
      expect(buildMagnetFromHash(hash, 'My Anime Episode 5')).toBe(
        'magnet:?xt=urn:btih:abcdef0123456789abcdef0123456789abcdef01&dn=My%20Anime%20Episode%205'
      );
    });

    it('omits display name for blank strings', () => {
      expect(buildMagnetFromHash(hash, '   ')).toBe(
        'magnet:?xt=urn:btih:abcdef0123456789abcdef0123456789abcdef01'
      );
    });
  });
});
