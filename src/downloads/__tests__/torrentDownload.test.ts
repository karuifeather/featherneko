/** P2P downloads: resolve + loopback copy against a fake torrent bridge / expo-file-system. */
const mockFromSavable = jest.fn();
const mockCreateDownloadTask = jest.fn();
jest.mock('expo-file-system', () => ({
  DownloadTask: { fromSavable: (...a: unknown[]) => mockFromSavable(...a) },
  File: class {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    static createDownloadTask(...a: unknown[]) {
      return mockCreateDownloadTask(...a);
    }
  },
}));
jest.mock('@/utils/adapters/realDebridAdapter', () => ({
  buildCandidateTorrents: jest.fn(),
}));
jest.mock('@/utils/localServer', () => ({}));

import {
  createExpoTransferTask,
  hashOf,
  MAX_TORRENT_STALLS,
  nextStallCount,
  P2P_NO_PEERS_MESSAGE,
  P2P_SERVER_DOWN_MESSAGE,
  P2P_UNSUPPORTED_MESSAGE,
  resolveTorrentStream,
  torrentEntryFileName,
  torrentErrorMessage,
  torrentResumeOffset,
  torrentSpaceNeeded,
  transferTorrentFile,
  type TorrentBridge,
  type TorrentPin,
  type TorrentTransferDeps,
  type TransferTask,
} from '@/downloads/torrentDownload';
import type { TorrentResult } from '@/utils/torrent/types';

const HASH = 'a'.repeat(40);
const torrent = (hash: string): TorrentResult => ({
  title: `T ${hash}`,
  magnet: `magnet:?xt=urn:btih:${hash}&tr=x`,
  hash,
  seeders: 10,
  leechers: 0,
  size: '',
  date: '',
  provider: 'nyaa',
});

function bridge(over: Partial<TorrentBridge> = {}): TorrentBridge {
  return {
    isAvailable: () => true,
    ensureServer: async () => ({ origin: 'http://127.0.0.1:8765' }),
    prepare: async (magnet) => ({
      infoHash: hashOf(magnet),
      name: 'n',
      files: [
        {
          index: 0,
          path: 'a/Show - 01.mkv',
          name: 'Show - 01.mkv',
          bytes: 500,
        },
        {
          index: 1,
          path: 'a/Show - 02.mkv',
          name: 'Show - 02.mkv',
          bytes: 600,
        },
      ],
    }),
    start: async (magnet, fileIndex) => ({
      infoHash: hashOf(magnet),
      name: 'n',
      fileIndex,
      filePath: 'p',
      fileName: fileIndex === 1 ? 'Show - 02.mkv' : 'Show - 01.mkv',
      fileSize: fileIndex === 1 ? 600 : 500,
      streamUrl: `http://127.0.0.1:8765/torrent/stream/${hashOf(magnet)}/${fileIndex}`,
    }),
    status: async (hash) => ({ infoHash: hash }) as never,
    pause: jest.fn(async () => {}),
    stop: jest.fn(async () => {}),
    ...over,
  };
}

describe('pure helpers', () => {
  it('hashOf reads magnets and hashes', () => {
    expect(hashOf(`magnet:?xt=urn:btih:${HASH.toUpperCase()}&dn=x`)).toBe(HASH);
    expect(hashOf(` ${HASH} `)).toBe(HASH);
  });

  it('names the entry after the torrent file', () => {
    expect(torrentEntryFileName('[Sub] Show - 01 [1080p].mkv')).toBe('video.mkv');
    expect(torrentEntryFileName('ep.mp4')).toBe('video.mp4');
    expect(torrentEntryFileName('')).toBe('video.mkv');
  });

  it('resumes only against the same torrent file', () => {
    const pin = { hash: HASH, fileIndex: 1, fileSize: 1000 };
    const prev = {
      torrentHash: HASH.toUpperCase(),
      torrentFileIndex: 1,
      torrentFileSize: 1000,
    };
    expect(torrentResumeOffset(prev, pin, 400)).toBe(400);
    expect(torrentResumeOffset(prev, pin, 0)).toBe(0);
    expect(torrentResumeOffset({ ...prev, torrentHash: 'b'.repeat(40) }, pin, 400)).toBe(0);
    expect(torrentResumeOffset({ ...prev, torrentFileIndex: 2 }, pin, 400)).toBe(0);
    expect(torrentResumeOffset({ ...prev, torrentFileSize: 999 }, pin, 400)).toBe(0);
    expect(torrentResumeOffset(prev, pin, 1001)).toBe(0);
    expect(torrentResumeOffset(undefined, pin, 400)).toBe(0);
  });

  it('needs twice the remaining size', () => {
    expect(torrentSpaceNeeded(1000, 400)).toBe(1200);
    expect(torrentSpaceNeeded(1000, 2000)).toBe(0);
  });

  it('counts stalls only without progress', () => {
    expect(nextStallCount(2, 100, 150)).toBe(0);
    expect(nextStallCount(2, 100, 100)).toBe(3);
  });

  it('maps native errors to clear messages', () => {
    expect(torrentErrorMessage(new Error('Timed out waiting for torrent peers/metadata. Try another'))).toBe(
      P2P_NO_PEERS_MESSAGE,
    );
    expect(torrentErrorMessage(new Error('In-phone torrent server is only available in the native Android app.'))).toBe(
      P2P_UNSUPPORTED_MESSAGE,
    );
    expect(torrentErrorMessage(new Error('No torrents available for this episode.'))).toMatch(/minimum seeders/);
  });
});

describe('resolveTorrentStream', () => {
  const input = { malId: 1, episodeNumber: 2, torrentPrefs: { minSeeders: 5 } };

  it('refuses without the native server', async () => {
    await expect(resolveTorrentStream(input, bridge({ isAvailable: () => false }), jest.fn())).rejects.toThrow(
      P2P_UNSUPPORTED_MESSAGE,
    );
    await expect(resolveTorrentStream(input, bridge({ ensureServer: async () => null }), jest.fn())).rejects.toThrow(
      P2P_SERVER_DOWN_MESSAGE,
    );
  });

  it('passes prefs (min seeders) and the pinned torrent, picks the episode file', async () => {
    const find = jest.fn(async () => [torrent(HASH)]);
    const res = await resolveTorrentStream(
      { ...input, torrentHash: HASH, magnet: torrent(HASH).magnet },
      bridge(),
      find,
    );
    expect(find).toHaveBeenCalledWith(
      HASH,
      2,
      expect.objectContaining({ minSeeders: 5, penalizeRdBlocked: false }),
      expect.objectContaining({
        magnet: torrent(HASH).magnet,
        torrentHash: HASH,
      }),
    );
    expect(res.url).toBe(`http://127.0.0.1:8765/torrent/stream/${HASH}/1`);
    expect(res.pin).toEqual({
      hash: HASH,
      magnet: torrent(HASH).magnet,
      fileIndex: 1,
      fileSize: 600,
      fileName: 'Show - 02.mkv',
    });
  });

  it('falls through failing torrents and reports no seeders', async () => {
    const b = bridge({
      prepare: async () => {
        throw new Error('Timed out waiting for torrent peers/metadata.');
      },
    });
    const find = jest.fn(async () => [torrent('1'.repeat(40)), torrent('2'.repeat(40))]);
    await expect(resolveTorrentStream(input, b, find)).rejects.toThrow(P2P_NO_PEERS_MESSAGE);
  });

  it('times out and stops the torrent being prepared', async () => {
    const b = bridge({ prepare: () => new Promise(() => {}) });
    const find = jest.fn(async () => [torrent(HASH)]);
    await expect(resolveTorrentStream(input, b, find, 20)).rejects.toThrow(P2P_NO_PEERS_MESSAGE);
    expect(b.stop).toHaveBeenCalledWith(torrent(HASH).magnet, true);
  });
});

describe('transferTorrentFile', () => {
  const pin: TorrentPin = {
    hash: HASH,
    magnet: 'm',
    fileIndex: 1,
    fileSize: 1000,
    fileName: 'x.mkv',
  };

  /** Each scripted attempt appends `add` bytes, then resolves / pauses / throws. */
  function setup(
    script: { add: number; end: 'done' | 'pause' | 'error' }[],
    over: Partial<TorrentTransferDeps> = {},
    initial = 0,
  ) {
    let size = initial;
    const offsets: number[] = [];
    const deps: TorrentTransferDeps = {
      bridge: bridge(),
      partialBytes: () => size,
      resetPartial: jest.fn(() => {
        size = 0;
      }),
      stopReason: () => undefined,
      onTask: jest.fn(),
      onProgress: jest.fn(),
      availableSpace: () => NaN,
      hasEnoughSpace: () => true,
      createTask: (_url, _uri, offset, opts): TransferTask => {
        offsets.push(offset);
        const step = script.shift() ?? { add: 0, end: 'error' as const };
        return {
          run: async () => {
            size += step.add;
            opts.onProgress?.({ bytesWritten: size, totalBytes: 1000 });
            if (step.end === 'error') throw new Error('unexpected end of stream');
            return step.end === 'pause' ? null : { uri: 'f' };
          },
          pause: jest.fn(),
          cancel: jest.fn(),
        };
      },
      ...over,
    };
    return { deps, offsets };
  }

  it('downloads in one go', async () => {
    const { deps, offsets } = setup([{ add: 1000, end: 'done' }]);
    await expect(transferTorrentFile('u', 'f', pin, 0, deps)).resolves.toEqual({
      state: 'done',
      bytes: 1000,
    });
    expect(offsets).toEqual([0]);
    expect(deps.resetPartial).toHaveBeenCalled();
    expect(deps.onProgress).toHaveBeenCalledWith(1000, 1000);
  });

  it('resumes in place after dropped connections while bytes arrive', async () => {
    const { deps, offsets } = setup([
      { add: 300, end: 'error' },
      { add: 300, end: 'done' }, // short "success": not accepted
      { add: 400, end: 'done' },
    ]);
    await expect(transferTorrentFile('u', 'f', pin, 0, deps)).resolves.toEqual({
      state: 'done',
      bytes: 1000,
    });
    expect(offsets).toEqual([0, 300, 600]);
  });

  it('continues a partial file from its offset', async () => {
    const t = setup([{ add: 600, end: 'done' }], {}, 400);
    await expect(transferTorrentFile('u', 'f', pin, 400, t.deps)).resolves.toEqual({ state: 'done', bytes: 1000 });
    expect(t.offsets).toEqual([400]);
    expect(t.deps.resetPartial).not.toHaveBeenCalled();
  });

  it('fails after repeated stalls with a clear message', async () => {
    const { deps, offsets } = setup(Array.from({ length: 5 }, () => ({ add: 0, end: 'error' as const })));
    await expect(transferTorrentFile('u', 'f', pin, 0, deps)).rejects.toThrow(/stalled/);
    expect(offsets).toHaveLength(MAX_TORRENT_STALLS);
  });

  it('fails right away when the torrent was stopped elsewhere', async () => {
    const { deps } = setup([{ add: 100, end: 'error' }], {
      bridge: bridge({ status: async () => null }),
    });
    await expect(transferTorrentFile('u', 'f', pin, 0, deps)).rejects.toThrow(/torrent was stopped/);
  });

  it('reports pause', async () => {
    const { deps } = setup([{ add: 100, end: 'pause' }]);
    await expect(transferTorrentFile('u', 'f', pin, 0, deps)).resolves.toEqual({
      state: 'paused',
    });
  });

  it('treats an error during a pause as paused', async () => {
    const { deps } = setup([{ add: 100, end: 'error' }], {
      stopReason: () => 'pause',
    });
    await expect(transferTorrentFile('u', 'f', pin, 0, deps)).resolves.toEqual({
      state: 'paused',
    });
  });

  it('refuses without room for the torrent cache too', async () => {
    const hasEnoughSpace = jest.fn(() => false);
    const { deps } = setup([], { availableSpace: () => 5000, hasEnoughSpace });
    await expect(transferTorrentFile('u', 'f', pin, 200, deps)).rejects.toThrow(/twice/);
    expect(hasEnoughSpace).toHaveBeenCalledWith(5000, 1600);
  });
});

describe('createExpoTransferTask', () => {
  beforeEach(() => {
    mockFromSavable.mockReset();
    mockCreateDownloadTask.mockReset();
  });

  it('starts fresh at offset 0', async () => {
    const downloadAsync = jest.fn(async () => 'file');
    mockCreateDownloadTask.mockReturnValue({
      downloadAsync,
      pause: jest.fn(),
      cancel: jest.fn(),
    });
    const t = createExpoTransferTask('http://127.0.0.1:1/torrent/stream/h/0', 'file:///d/video.mkv', 0, {});
    await t.run();
    expect(mockCreateDownloadTask).toHaveBeenCalledWith(
      'http://127.0.0.1:1/torrent/stream/h/0',
      expect.objectContaining({ uri: 'file:///d/video.mkv' }),
      expect.objectContaining({ sessionType: 'foreground' }),
    );
    expect(downloadAsync).toHaveBeenCalled();
  });

  it('resumes with the byte offset against the current URL', async () => {
    const resumeAsync = jest.fn(async () => null);
    mockFromSavable.mockReturnValue({
      resumeAsync,
      pause: jest.fn(),
      cancel: jest.fn(),
    });
    const t = createExpoTransferTask('http://127.0.0.1:2/torrent/stream/h/0', 'file:///d/video.mkv', 1234, {});
    await expect(t.run()).resolves.toBeNull();
    expect(mockFromSavable).toHaveBeenCalledWith(
      {
        url: 'http://127.0.0.1:2/torrent/stream/h/0',
        fileUri: 'file:///d/video.mkv',
        isDirectory: false,
        resumeData: '1234',
      },
      expect.objectContaining({ sessionType: 'foreground' }),
    );
  });
});
