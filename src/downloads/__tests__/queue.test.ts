import {
  downloadKindFor,
  hasEnoughSpace,
  MIN_FREE_BYTES,
  normalizeAfterRestart,
  pickDownloadSource,
  pickDownloadsToStart,
  shouldReResolve,
} from '@/downloads/queue';
import type { DownloadRecord } from '@/downloads/types';

const rec = (id: string, status: DownloadRecord['status'], createdAt: number): DownloadRecord => ({
  id,
  malId: 1,
  episodeNumber: 1,
  animeTitle: 'A',
  status,
  resolve: { malId: 1, episodeNumber: 1, engine: 'direct', dub: false },
  dirName: id,
  bytesWritten: 0,
  totalBytes: 0,
  progress: 0,
  createdAt,
  updatedAt: createdAt,
});

describe('pickDownloadsToStart', () => {
  const p2p = (id: string, status: DownloadRecord['status'], createdAt: number): DownloadRecord => ({
    ...rec(id, status, createdAt),
    resolve: { malId: 1, episodeNumber: 1, engine: 'torrent', dub: false },
  });
  it('runs at most one P2P download at a time', () => {
    const list = [p2p('t1', 'queued', 1), p2p('t2', 'queued', 2), rec('d', 'queued', 3)];
    expect(pickDownloadsToStart(list, new Set(), 2)).toEqual(['t1', 'd']);
    expect(pickDownloadsToStart([{ ...list[0], status: 'downloading' }, ...list.slice(1)], new Set(['t1']), 2)).toEqual(['d']);
  });

  const records = [rec('c', 'queued', 3), rec('a', 'queued', 1), rec('b', 'queued', 2), rec('d', 'paused', 0)];
  it('fills free slots oldest first', () => {
    expect(pickDownloadsToStart(records, new Set(), 2)).toEqual(['a', 'b']);
  });
  it('respects running jobs', () => {
    expect(pickDownloadsToStart(records, new Set(['x']), 2)).toEqual(['a']);
    expect(pickDownloadsToStart(records, new Set(['x', 'y']), 2)).toEqual([]);
  });
  it('skips ids already running', () => {
    expect(pickDownloadsToStart(records, new Set(['a']), 2)).toEqual(['b']);
  });
});

describe('normalizeAfterRestart', () => {
  it('pauses interrupted transfers and drops junk', () => {
    const out = normalizeAfterRestart({
      items: {
        a: rec('a', 'downloading', 1),
        b: rec('b', 'resolving', 1),
        c: rec('c', 'completed', 1),
        d: rec('d', 'queued', 1),
        junk: null as unknown as DownloadRecord,
      },
    });
    expect(out.items.a.status).toBe('paused');
    expect(out.items.b.status).toBe('paused');
    expect(out.items.c.status).toBe('completed');
    expect(out.items.d.status).toBe('queued');
    expect(out.items.junk).toBeUndefined();
    expect(normalizeAfterRestart(undefined)).toEqual({ items: {} });
  });
});

describe('hasEnoughSpace', () => {
  it('blocks below the minimum and when the known size does not fit', () => {
    expect(hasEnoughSpace(MIN_FREE_BYTES - 1)).toBe(false);
    expect(hasEnoughSpace(10 * 1024 ** 3)).toBe(true);
    expect(hasEnoughSpace(1024 ** 3, 1024 ** 3)).toBe(false);
    expect(hasEnoughSpace(NaN)).toBe(true);
  });
});

describe('shouldReResolve', () => {
  it('detects expired links', () => {
    expect(shouldReResolve(new Error('HTTP 403 fetching x'))).toBe(true);
    expect(shouldReResolve({ response: { status: 410 } })).toBe(true);
    expect(shouldReResolve(new Error('Network request failed'))).toBe(false);
  });
});

describe('downloadKindFor / pickDownloadSource', () => {
  const mp4 = { url: 'https://x/v.mp4', quality: '720p', isM3U8: false, streamType: 'mp4' as const };
  const hls = { url: 'https://x/m.m3u8', quality: '1080p', isM3U8: true, streamType: 'hls' as const };
  const dash = { url: 'https://x/m.mpd', quality: '1080p', isM3U8: false, streamType: 'dash' as const };
  const embed = { url: 'https://x/e', quality: 'auto', isM3U8: false, streamType: 'embed' as const };

  it('classifies per platform', () => {
    expect(downloadKindFor(mp4, 'ios')).toBe('mp4');
    expect(downloadKindFor(hls, 'android')).toBe('hls');
    expect(downloadKindFor(hls, 'ios')).toBe('hls');
    expect(downloadKindFor(dash, 'android')).toBeNull();
    expect(downloadKindFor(embed, 'android')).toBeNull();
    expect(downloadKindFor(mp4, 'web')).toBeNull();
    expect(downloadKindFor({ ...mp4, url: 'http://127.0.0.1:1/torrent/x' }, 'android')).toBe('mp4');
    expect(downloadKindFor({ ...mp4, url: 'magnet:?xt=1' }, 'android')).toBeNull();
  });

  it('picks saved quality, else highest', () => {
    expect(pickDownloadSource([mp4, hls], 'android')?.source).toBe(hls);
    expect(pickDownloadSource([mp4, hls], 'android', '720p')?.source).toBe(mp4);
    expect(pickDownloadSource([mp4, hls], 'ios')?.source).toBe(mp4);
    expect(pickDownloadSource([hls], 'ios')?.source).toBe(hls);
    expect(pickDownloadSource([dash, embed], 'android')).toBeNull();
  });
});
