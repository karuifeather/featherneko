/**
 * Tests for in-phone LocalServer wrapper, Android proxy URL resolution,
 * batch-episode video picking, and LocalTorrentAdapter (no-debrid P2P streaming).
 */

const mockStartServer = jest.fn();
const mockGetServerInfo = jest.fn();
const mockPrepareTorrent = jest.fn();
const mockStartTorrentStream = jest.fn();
const mockGetTorrentStatus = jest.fn();
const mockPauseTorrent = jest.fn();
const mockStopTorrent = jest.fn();
const mockClearTorrentCache = jest.fn();

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  NativeModules: {
    LocalServer: {
      startServer: (...args: unknown[]) => mockStartServer(...args),
      getServerInfo: (...args: unknown[]) => mockGetServerInfo(...args),
      prepareTorrent: (...args: unknown[]) => mockPrepareTorrent(...args),
      startTorrentStream: (...args: unknown[]) => mockStartTorrentStream(...args),
      getTorrentStatus: (...args: unknown[]) => mockGetTorrentStatus(...args),
      pauseTorrent: (...args: unknown[]) => mockPauseTorrent(...args),
      stopTorrent: (...args: unknown[]) => mockStopTorrent(...args),
      clearTorrentCache: (...args: unknown[]) => mockClearTorrentCache(...args),
    },
  },
}));

jest.mock('@/utils/torrent/search', () => ({
  searchTorrentsForEpisode: jest.fn(),
}));

import { Platform } from 'react-native';
import { LocalTorrentAdapter } from '../adapters/localTorrentAdapter';
import { pickBestDebridVideoFile } from '../debrid/videoPick';
import {
  ensureLocalServerStarted,
  getLocalServerOrigin,
  isLocalServerAvailable,
  resetLocalServerCacheForTest,
} from '../localServer';
import {
  getDirectFetchProxyUrl,
  getNyaaProxyBaseUrl,
  getRealDebridApiBaseUrl,
  getStreamProxyOrigin,
  getTorrentFetchProxyUrl,
  maybeProxyStreamUrl,
} from '../streamingEnv';
import { searchTorrentsForEpisode } from '../torrent/search';

const mockedSearchTorrents = searchTorrentsForEpisode as jest.MockedFunction<
  typeof searchTorrentsForEpisode
>;

describe('in-phone LocalServer & P2P torrent streaming', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetLocalServerCacheForTest();
    (Platform as { OS: string }).OS = 'android';
    mockStartServer.mockResolvedValue({
      running: true,
      port: 11470,
      origin: 'http://127.0.0.1:11470',
    });
  });

  it('starts LocalServer once and caches origin for Android proxy routing', async () => {
    expect(isLocalServerAvailable()).toBe(true);
    expect(getLocalServerOrigin()).toBeNull();

    const [a, b] = await Promise.all([ensureLocalServerStarted(), ensureLocalServerStarted()]);
    expect(a).toEqual({ port: 11470, origin: 'http://127.0.0.1:11470' });
    expect(b).toEqual({ port: 11470, origin: 'http://127.0.0.1:11470' });
    expect(mockStartServer).toHaveBeenCalledTimes(1);

    expect(getStreamProxyOrigin()).toBe('http://127.0.0.1:11470');
    expect(getDirectFetchProxyUrl()).toBe('http://127.0.0.1:11470/direct-fetch');
    expect(getTorrentFetchProxyUrl()).toBe('http://127.0.0.1:11470/torrent-fetch');
    expect(getNyaaProxyBaseUrl()).toBe('http://127.0.0.1:11470/nyaa');
    // Debrid REST API calls go direct HTTPS on Android native even if .env has dev proxy URLs.
    expect(getRealDebridApiBaseUrl()).toBe('https://api.real-debrid.com/rest/1.0');
  });

  it('proxies HLS and header-locked direct streams through LocalServer while keeping loopback torrent and headerless debrid streams unproxied', async () => {
    await ensureLocalServerStarted();

    const hls = maybeProxyStreamUrl(
      'https://cdn.example/master.m3u8',
      { Referer: 'https://anineko.to/' },
      true
    );
    expect(hls).toEqual({
      url: `http://127.0.0.1:11470/proxy?url=${encodeURIComponent(
        'https://cdn.example/master.m3u8'
      )}&referer=${encodeURIComponent('https://anineko.to/')}`,
      clearHeaders: true,
    });

    const headerLockedMp4 = maybeProxyStreamUrl(
      'https://cdn.example/ep1.mp4',
      { Referer: 'https://aniwaves.ru/' },
      false
    );
    expect(headerLockedMp4).toEqual({
      url: `http://127.0.0.1:11470/proxy?url=${encodeURIComponent(
        'https://cdn.example/ep1.mp4'
      )}&referer=${encodeURIComponent('https://aniwaves.ru/')}`,
      clearHeaders: true,
    });

    const p2pUrl = 'http://127.0.0.1:11470/torrent/stream/abcdef0123456789abcdef0123456789abcdef01/0/ep.mkv';
    expect(maybeProxyStreamUrl(p2pUrl, null, false)).toEqual({
      url: p2pUrl,
      clearHeaders: false,
    });

    const rdUrl = 'https://download.real-debrid.com/d/FILE123/Episode.mp4';
    expect(maybeProxyStreamUrl(rdUrl, null, false)).toEqual({
      url: rdUrl,
      clearHeaders: false,
    });
  });

  it('picks matching episode file inside a batch torrent while skipping OP/ED extras', () => {
    const files = [
      { index: 0, path: 'Show/NCOP1.mkv', name: 'NCOP1.mkv', bytes: 80_000_000 },
      { index: 1, path: 'Show/Show - 01 (1080p).mkv', name: 'Show - 01 (1080p).mkv', bytes: 600_000_000 },
      { index: 2, path: 'Show/Show - 05 (1080p).mkv', name: 'Show - 05 (1080p).mkv', bytes: 620_000_000 },
      { index: 3, path: 'Show/Show - 12 (1080p).mkv', name: 'Show - 12 (1080p).mkv', bytes: 900_000_000 },
    ];
    const picked = pickBestDebridVideoFile(files, 5);
    expect(picked?.index).toBe(2);
  });

  it('resolves P2P torrent stream via LocalTorrentAdapter without a Debrid API key and falls back on dead torrent', async () => {
    const hash1 = '1111111111111111111111111111111111111111';
    const hash2 = '2222222222222222222222222222222222222222';
    mockedSearchTorrents.mockResolvedValueOnce([
      {
        title: '[SubsPlease] Frieren - 05 (1080p).mkv',
        magnet: `magnet:?xt=urn:btih:${hash1}`,
        hash: hash1,
        seeders: 40,
        leechers: 2,
        size: '1.3 GiB',
        date: '2026-01-01',
        provider: 'nyaa',
      },
      {
        title: '[Erai-raws] Frieren - 05 (1080p).mkv',
        magnet: `magnet:?xt=urn:btih:${hash2}`,
        hash: hash2,
        seeders: 25,
        leechers: 1,
        size: '1.2 GiB',
        date: '2026-01-01',
        provider: 'animetosho',
      },
    ]);

    mockPrepareTorrent
      .mockRejectedValueOnce(new Error('Timed out waiting for metadata'))
      .mockResolvedValueOnce({
        infoHash: hash2,
        name: '[Erai-raws] Frieren - 05 (1080p).mkv',
        files: [{ index: 0, path: 'Frieren - 05.mkv', name: 'Frieren - 05.mkv', bytes: 1_200_000_000 }],
      });

    mockStartTorrentStream.mockResolvedValueOnce({
      infoHash: hash2,
      name: '[Erai-raws] Frieren - 05 (1080p).mkv',
      fileIndex: 0,
      filePath: 'Frieren - 05.mkv',
      fileName: 'Frieren - 05.mkv',
      fileSize: 1_200_000_000,
      streamUrl: `http://127.0.0.1:11470/torrent/stream/${hash2}/0/Frieren%20-%2005.mkv`,
    });

    const adapter = new LocalTorrentAdapter();
    const res = await adapter.fetchStream(hash1, 5, {
      magnet: `magnet:?xt=urn:btih:${hash1}`,
      torrentHash: hash1,
      titleEnglish: 'Frieren',
    });

    expect(mockedSearchTorrents).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ penalizeRdBlocked: false })
    );
    expect(res.sources[0].url).toBe(
      `http://127.0.0.1:11470/torrent/stream/${hash2}/0/Frieren%20-%2005.mkv`
    );
    expect(res.sources[0].isM3U8).toBe(false);
    expect(res.torrentInfoHash).toBe(hash2);
    expect(res.providerId).toBe('torrent');
  });
});
