/**
 * Tests for streamingApi registry, KuhiAnimeApiAdapter, DirectStreamingAdapter, and streamCache.
 */

jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

jest.mock('axios', () => ({
  get: jest.fn(),
  post: jest.fn(),
}));

import axios from 'axios';
import { KuhiAnimeApiAdapter } from '../adapters/kuhiAdapter';
import { DirectStreamingAdapter } from '../adapters/directAdapter';
import { LocalTorrentAdapter } from '../adapters/localTorrentAdapter';
import * as raceModule from '../direct/race';
import {
  buildStreamCacheKey,
  clearResolvedStreamCache,
  getCachedStreamResult,
  setCachedStreamResult,
} from '../streamCache';
import { createStreamingApi, getRegisteredStreamingAdapters } from '../streamingApi';

const mockedGet = axios.get as jest.MockedFunction<typeof axios.get>;

describe('streamingApi & adapters', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearResolvedStreamCache();
  });

  it('registers all 7 streaming adapters', () => {
    const keys = getRegisteredStreamingAdapters();
    expect(keys).toEqual(
      expect.arrayContaining(['realdebrid', 'alldebrid', 'torbox', 'premiumize', 'torrent', 'direct', 'kuhi'])
    );
    expect(createStreamingApi({ adapterKey: 'torrent' })).toBeInstanceOf(LocalTorrentAdapter);
    expect(createStreamingApi({ adapterKey: 'direct' })).toBeInstanceOf(DirectStreamingAdapter);
    expect(createStreamingApi({ adapterKey: 'kuhi', kuhiApiUrl: 'http://localhost:8000' })).toBeInstanceOf(
      KuhiAnimeApiAdapter
    );
  });

  it('KuhiAnimeApiAdapter extracts playable streams and subtitles', async () => {
    mockedGet.mockResolvedValueOnce({
      data: {
        provider: 'anineko',
        streams: [
          { type: 'embed', url: 'https://embed.test/1', server: 'Embed', referer: 'https://embed.test/' },
          {
            type: 'hls',
            url: 'https://cdn.test/master.m3u8',
            server: 'AniNeko',
            quality: '1080p',
            referer: 'https://anineko.to/',
          },
        ],
        subtitles: [{ url: 'https://cdn.test/en.vtt', label: 'English', srclang: 'en', default: true }],
      },
    } as never);

    const adapter = new KuhiAnimeApiAdapter('http://127.0.0.1:8000/');
    const res = await adapter.fetchStream('21', 5, { anilistId: 21, dub: false });

    expect(mockedGet).toHaveBeenCalledWith(
      'http://127.0.0.1:8000/anime/extract/21',
      expect.objectContaining({ params: { e: 5, type: 'sub' } })
    );
    expect(res.sources).toHaveLength(1);
    expect(res.sources[0].url).toBe('https://cdn.test/master.m3u8');
    expect(res.sources[0].isM3U8).toBe(true);
    expect(res.headers).toEqual({ Referer: 'https://anineko.to/', Origin: 'https://anineko.to' });
    expect(res.providerName).toBe('Kuhi · anineko');
    expect(res.subtitles).toHaveLength(1);
  });

  it('DirectStreamingAdapter calls raceDirectWatch and formats StreamResult', async () => {
    jest.spyOn(raceModule, 'raceDirectWatch').mockResolvedValueOnce({
      provider: 'kaa',
      defaultProvider: 'kaa',
      streams: [
        {
          url: 'https://hls.krussdomi.com/manifest/abc/master.m3u8',
          type: 'hls',
          server: 'VidStreaming',
          audio: 'sub',
          referer: 'https://krussdomi.com/',
        },
      ],
      subtitles: [],
      timings: { kaa: { seconds: 0.4, ok: true } },
    });

    const adapter = new DirectStreamingAdapter({ enabledProviders: ['kaa'] });
    const res = await adapter.fetchStream('21', 1, {
      anilistId: 21,
      titleEnglish: 'One Piece',
    });

    expect(res.providerId).toBe('kaa');
    expect(res.providerName).toBe('KickAssAnime');
    expect(res.sources[0].url).toBe('https://hls.krussdomi.com/manifest/abc/master.m3u8');
    expect(res.headers).toEqual({
      Referer: 'https://krussdomi.com/',
      Origin: 'https://krussdomi.com',
    });
  });

  it('caches and clears resolved streams cleanly', () => {
    const key = buildStreamCacheKey({ mode: 'debrid', animeKey: '21', episode: 3, audio: 'sub' });
    const sample = { sources: [{ url: 'https://cdn/ep3.mp4', quality: 'default', isM3U8: false }] };
    setCachedStreamResult(key, sample, true);
    expect(getCachedStreamResult(key)).toEqual(sample);
    clearResolvedStreamCache();
    expect(getCachedStreamResult(key)).toBeNull();
  });
});
