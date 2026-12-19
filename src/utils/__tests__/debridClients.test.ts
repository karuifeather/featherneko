/**
 * Tests for AllDebrid, TorBox, Premiumize clients and DebridAdapter.
 */

jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

const mockGet = jest.fn();
const mockPost = jest.fn();

jest.mock('axios', () => ({
  create: jest.fn(() => ({
    get: mockGet,
    post: mockPost,
  })),
}));

jest.mock('@/utils/torrent/search', () => ({
  searchTorrentsForEpisode: jest.fn(),
}));

jest.mock('@/utils/torrent/providers/nyaa', () => ({
  searchNyaa: jest.fn(),
  nyaaPageHasNext: jest.fn(() => false),
}));

import { DebridAdapter } from '../adapters/debridAdapter';
import { flattenAllDebridFiles, resolveAllDebridMagnet, validateAllDebridToken } from '../debrid/allDebridClient';
import { resolvePremiumizeMagnet, validatePremiumizeToken } from '../debrid/premiumizeClient';
import { resolveTorboxMagnet, validateTorboxToken } from '../debrid/torboxClient';

const HASH = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const MAGNET = `magnet:?xt=urn:btih:${HASH}&dn=Anime`;

describe('multi-debrid clients', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('AllDebrid', () => {
    it('validates user token', async () => {
      mockGet.mockResolvedValueOnce({
        data: { status: 'success', data: { user: { username: 'neko', isPremium: true } } },
      });
      const user = await validateAllDebridToken('ad-key');
      expect(user).toEqual({ username: 'neko', email: undefined, isPremium: true });
    });

    it('flattens nested v4.1 file trees and picks best video', () => {
      const files = flattenAllDebridFiles([
        { n: 'Subs', e: [{ n: 'en.ass', s: 5000, l: 'https://ad.com/sub' }] },
        { n: 'Episode 05.mp4', s: 400_000_000, l: 'https://ad.com/mp4' },
        { n: 'Episode 05.mkv', s: 900_000_000, l: 'https://ad.com/mkv' },
      ]);
      expect(files).toHaveLength(3);
      expect(files[1].path).toBe('Episode 05.mp4');
    });

    it('uploads magnet, polls status, and unlocks video link', async () => {
      mockPost
        .mockResolvedValueOnce({
          data: { status: 'success', data: { magnets: [{ id: 42 }] } },
        })
        .mockResolvedValueOnce({
          data: { status: 'success', data: { link: 'https://cdn.alldebrid.com/ep.mp4', filename: 'ep.mp4' } },
        });
      mockGet.mockResolvedValueOnce({
        data: {
          status: 'success',
          data: {
            magnets: {
              statusCode: 4,
              files: [{ n: 'ep.mp4', s: 1234567, l: 'https://alldebrid.com/f/1' }],
            },
          },
        },
      });

      const resolved = await resolveAllDebridMagnet('ad-key', MAGNET, { intervalMs: 1 });
      expect(resolved.url).toBe('https://cdn.alldebrid.com/ep.mp4');
    });
  });

  describe('TorBox', () => {
    it('validates user token', async () => {
      mockGet.mockResolvedValueOnce({
        data: { success: true, data: { email: 'user@example.com', plan: 1, is_subscribed: true } },
      });
      const user = await validateTorboxToken('tb-key');
      expect(user).toEqual({ username: 'user@example.com', email: 'user@example.com', isPremium: true });
    });

    it('creates torrent, polls mylist, and requests download link', async () => {
      mockPost.mockResolvedValueOnce({
        data: { success: true, data: { torrent_id: 99 } },
      });
      mockGet
        .mockResolvedValueOnce({
          data: {
            success: true,
            data: {
              id: 99,
              download_present: true,
              files: [
                { id: 1, name: 'ep05.ass', size: 1000 },
                { id: 2, name: 'ep05.mp4', size: 500_000_000 },
              ],
            },
          },
        })
        .mockResolvedValueOnce({
          data: { success: true, data: 'https://cdn.torbox.app/ep05.mp4' },
        });

      const resolved = await resolveTorboxMagnet('tb-key', MAGNET, { intervalMs: 1 });
      expect(resolved.url).toBe('https://cdn.torbox.app/ep05.mp4');
    });
  });

  describe('Premiumize', () => {
    it('validates user token', async () => {
      const future = Math.floor(Date.now() / 1000) + 86400;
      mockGet.mockResolvedValueOnce({
        data: { status: 'success', customer_id: 777, premium_until: future },
      });
      const user = await validatePremiumizeToken('pm-key');
      expect(user).toEqual({ username: 'Customer 777', isPremium: true });
    });

    it('uses fast directdl path for cached magnets', async () => {
      mockPost.mockResolvedValueOnce({
        data: {
          status: 'success',
          content: [
            { path: 'ep05.mkv', size: 900_000_000, link: 'https://pm.me/mkv' },
            { path: 'ep05.mp4', size: 400_000_000, link: 'https://pm.me/mp4' },
          ],
        },
      });

      const resolved = await resolvePremiumizeMagnet('pm-key', MAGNET);
      expect(resolved.url).toBe('https://pm.me/mp4');
    });
  });

  describe('DebridAdapter', () => {
    it('resolves stream via Premiumize directdl', async () => {
      mockPost.mockResolvedValueOnce({
        data: {
          status: 'success',
          content: [{ path: 'ep05.mp4', size: 400_000_000, link: 'https://pm.me/cached.mp4' }],
        },
      });

      const adapter = new DebridAdapter('premiumize', 'pm-key');
      const result = await adapter.fetchStream(HASH, 5, { magnet: MAGNET, torrentHash: HASH });

      expect(result.sources[0].url).toBe('https://pm.me/cached.mp4');
      expect(mockPost).toHaveBeenCalledTimes(1);
    });
  });
});
