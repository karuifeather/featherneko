/**
 * Tests for RealDebridAdapter with mocked RD client and torrent search.
 */

import { RealDebridAdapter } from '../adapters/realDebridAdapter';

const HASH_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const HASH_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const MAGNET_A = `magnet:?xt=urn:btih:${HASH_A}&dn=Blocked`;
const MAGNET_B = `magnet:?xt=urn:btih:${HASH_B}&dn=Working`;

jest.mock('@/utils/torrent/search', () => ({
  searchTorrentsForEpisode: jest.fn(),
}));

jest.mock('@/utils/realDebridClient', () => {
  class RealDebridError extends Error {
    name = 'RealDebridError';
    status?: number;
    errorCode?: number;
    constructor(message: string, status?: number, errorCode?: number) {
      super(message);
      this.status = status;
      this.errorCode = errorCode;
    }
  }

  return {
    addMagnet: jest.fn(),
    getTorrentInfo: jest.fn(),
    pickBestVideoFile: jest.fn(),
    pollUntilReady: jest.fn(),
    selectFiles: jest.fn(),
    unrestrictLink: jest.fn(),
    RealDebridError,
    RD_USER_MESSAGES: {
      noVideoFile: 'no video',
      torrentFailed: 'failed',
      infringingFile: 'infringing',
      infringingFileExhausted: 'all infringing',
    },
    isRetriableTorrentError: jest.fn((error: unknown) => {
      const err = error as { message?: string; errorCode?: number };
      return err?.errorCode === 35 || /infringing/i.test(err?.message ?? '');
    }),
  };
});

jest.mock('@/utils/torrent/providers/nyaa', () => ({
  searchNyaa: jest.fn(),
  nyaaPageHasNext: jest.fn(() => false),
}));

import {
  addMagnet,
  getTorrentInfo,
  pollUntilReady,
  RealDebridError,
  unrestrictLink,
} from '@/utils/realDebridClient';
import { searchTorrentsForEpisode } from '@/utils/torrent/search';

const mockedAddMagnet = addMagnet as jest.MockedFunction<typeof addMagnet>;
const mockedGetTorrentInfo = getTorrentInfo as jest.MockedFunction<typeof getTorrentInfo>;
const mockedPollUntilReady = pollUntilReady as jest.MockedFunction<typeof pollUntilReady>;
const mockedUnrestrictLink = unrestrictLink as jest.MockedFunction<typeof unrestrictLink>;
const mockedSearchEpisode = searchTorrentsForEpisode as jest.MockedFunction<
  typeof searchTorrentsForEpisode
>;

const downloadedTorrent = {
  id: 'RD123',
  filename: 'episode.mkv',
  original_filename: 'episode.mkv',
  hash: HASH_A,
  bytes: 500_000_000,
  original_bytes: 500_000_000,
  host: 'real-debrid.com',
  split: 0,
  progress: 100,
  status: 'downloaded' as const,
  added: '2024-01-01',
  files: [],
  links: ['https://real-debrid.com/d/ABCDEF'],
};

describe('RealDebridAdapter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedSearchEpisode.mockResolvedValue([]);
    mockedGetTorrentInfo.mockResolvedValue(downloadedTorrent);
    mockedPollUntilReady.mockResolvedValue(downloadedTorrent);
  });

  it('fetchStream resolves magnet from options and returns unrestricted download URL', async () => {
    mockedAddMagnet.mockResolvedValue({ id: 'RD123', uri: MAGNET_A });
    mockedUnrestrictLink.mockResolvedValue({
      id: 'link1',
      filename: 'episode.mkv',
      mimeType: 'video/x-matroska',
      filesize: 500_000_000,
      link: 'https://real-debrid.com/d/ABCDEF',
      host: 'real-debrid.com',
      chunks: 1,
      crc: 0,
      download: 'https://download.real-debrid.com/episode.mkv',
      streamable: 1,
    });

    const adapter = new RealDebridAdapter('test-token');
    const result = await adapter.fetchStream('ignored', 5, {
      magnet: MAGNET_A,
      torrentHash: HASH_A,
    });

    expect(mockedAddMagnet).toHaveBeenCalledWith('test-token', MAGNET_A);
    expect(result.sources[0].url).toBe('https://download.real-debrid.com/episode.mkv');
  });

  it('retries the next torrent when Real-Debrid returns infringing_file', async () => {
    mockedSearchEpisode.mockResolvedValue([
      {
        title: '[Erai-raws] Anime - 05 (1080p CR WEB-DL)',
        magnet: MAGNET_A,
        hash: HASH_A,
        seeders: 10,
        leechers: 0,
        size: '500 MiB',
        date: '',
        provider: 'nyaa',
      },
      {
        title: '[SubsPlease] Anime - 05 (1080p)',
        magnet: MAGNET_B,
        hash: HASH_B,
        seeders: 8,
        leechers: 0,
        size: '480 MiB',
        date: '',
        provider: 'nyaa',
      },
    ]);

    mockedAddMagnet
      .mockResolvedValueOnce({ id: 'RD1', uri: MAGNET_A })
      .mockResolvedValueOnce({ id: 'RD2', uri: MAGNET_B });

    mockedUnrestrictLink
      .mockRejectedValueOnce(new RealDebridError('infringing', 451, 35))
      .mockResolvedValueOnce({
        id: 'link2',
        filename: 'episode.mp4',
        mimeType: 'video/mp4',
        filesize: 400_000_000,
        link: 'https://real-debrid.com/d/XYZ',
        host: 'real-debrid.com',
        chunks: 1,
        crc: 0,
        download: 'https://download.real-debrid.com/episode.mp4',
        streamable: 1,
      });

    const adapter = new RealDebridAdapter('test-token');
    const result = await adapter.fetchStream(HASH_A, 5, {
      magnet: MAGNET_A,
      torrentHash: HASH_A,
    });

    expect(mockedAddMagnet).toHaveBeenCalledTimes(2);
    expect(result.sources[0].url).toBe('https://download.real-debrid.com/episode.mp4');
  });

  it('throws when API token is missing', async () => {
    const adapter = new RealDebridAdapter('  ');
    await expect(
      adapter.fetchStream(HASH_A, 1, { magnet: MAGNET_A, torrentHash: HASH_A })
    ).rejects.toThrow('Real-Debrid API token not configured');
  });
});
