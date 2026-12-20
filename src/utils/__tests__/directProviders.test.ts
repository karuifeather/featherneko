/**
 * Tests for direct streaming providers, title matching, and fastest-wins race engine.
 */

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));

import { diceCoeff, titleScore } from '../direct/match';
import {
  DIRECT_PROVIDER_CATALOG,
  getDirectProvider,
} from '../direct/providers';
import { extractAnibdVideoUrl } from '../direct/providers/anibd';
import { decodeMkissaHexUrl } from '../direct/providers/mkissa';
import {
  clearDirectProviderStats,
  clearDirectWatchCache,
  getDirectProviderStats,
  raceDirectWatch,
} from '../direct/race';
import type { DirectContext, DirectProviderId } from '../direct/types';
import { DirectRaceError, HEDGE_DELAY_MS, triedProvidersOf } from '../direct/race';
import * as showMatchCache from '../direct/showMatchCache';
import { SourceUnavailableError } from '@/cache/net/netErrors';

const TEST_CTX: DirectContext = {
  media: {
    id: 21,
    idMal: 21,
    title: { english: 'One Piece', romaji: 'ONE PIECE' },
    format: 'TV',
    status: 'RELEASING',
    episodes: 1100,
  },
  anizip: null,
};

describe('direct providers', () => {
  beforeEach(() => {
    clearDirectWatchCache();
    clearDirectProviderStats();
    jest.restoreAllMocks();
  });

  it('registers all 10 providers in DIRECT_PROVIDER_CATALOG', () => {
    expect(DIRECT_PROVIDER_CATALOG).toHaveLength(10);
    for (const meta of DIRECT_PROVIDER_CATALOG) {
      expect(getDirectProvider(meta.id)).not.toBeNull();
    }
  });

  it('computes Sørensen-Dice similarity and titleScore accurately', () => {
    expect(diceCoeff('Frieren', 'Frieren')).toBe(1);
    expect(titleScore('Frieren Season 2', 'Frieren Season 2', 'frieren-season-2')).toBeGreaterThan(0.9);
    expect(titleScore('Frieren Season 2', 'Frieren', 'frieren')).toBeLessThan(0.7);
  });

  it('decodes mkissa hex-encoded URLs', () => {
    // 'https://' -> 50 4c 4c 48 4b 02 17 17
    expect(decodeMkissaHexUrl('504c4c484b021717')).toBe('https://');
  });

  it('extracts AniBD relative and absolute videoUrl', () => {
    expect(extractAnibdVideoUrl('var x = { videoUrl: "/hls/1.m3u8" }', 'https://ep.test')).toBe(
      'https://ep.test/hls/1.m3u8'
    );
    expect(extractAnibdVideoUrl('videoUrl: "https://cdn.test/a.m3u8"', 'https://ep.test')).toBe(
      'https://cdn.test/a.m3u8'
    );
  });

  it('races providers and picks the fastest playable HLS/MP4 winner', async () => {
    const anineko = getDirectProvider('anineko')!;
    const kaa = getDirectProvider('kaa')!;

    jest.spyOn(anineko, 'watch').mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve([
                {
                  url: 'https://slow.test/master.m3u8',
                  type: 'hls',
                  server: 'AniNeko',
                  audio: 'sub',
                },
              ]),
            80
          )
        )
    );
    jest.spyOn(kaa, 'watch').mockResolvedValue([
      {
        url: 'https://fast.test/master.m3u8',
        type: 'hls',
        server: 'KAA',
        audio: 'sub',
        subtitles: [{ url: 'https://fast.test/en.vtt', label: 'English', srclang: 'en' }],
      },
    ]);

    const result = await raceDirectWatch({
      context: TEST_CTX,
      episode: 1,
      audio: 'sub',
      enabledProviders: ['anineko', 'kaa'],
    });

    expect(result.provider).toBe('kaa');
    expect(result.streams[0].url).toBe('https://fast.test/master.m3u8');
    expect(result.subtitles).toHaveLength(1);
    expect(getDirectProviderStats().kaa.failures).toBe(0);
  });

  it('falls back to racing when preferred provider fails', async () => {
    const anineko = getDirectProvider('anineko')!;
    const kaa = getDirectProvider('kaa')!;

    jest.spyOn(anineko, 'watch').mockRejectedValue(new Error('404'));
    jest.spyOn(kaa, 'watch').mockResolvedValue([
      { url: 'https://kaa.test/ep1.m3u8', type: 'hls', server: 'KAA', audio: 'sub' },
    ]);

    const result = await raceDirectWatch({
      context: TEST_CTX,
      episode: 1,
      audio: 'sub',
      enabledProviders: ['anineko', 'kaa'],
      preferredProvider: 'anineko' as DirectProviderId,
    });

    expect(result.provider).toBe('kaa');
    expect(result.requestedProvider).toBe('anineko');
    expect(getDirectProviderStats().anineko.failures).toBe(1);
  });

  it('moves on at once when a provider host is short-circuited, keeping its show match', async () => {
    const anineko = getDirectProvider('anineko')!;
    const kaa = getDirectProvider('kaa')!;
    const invalidate = jest.spyOn(showMatchCache, 'invalidateShowMatchOnce');
    jest.spyOn(anineko, 'watch').mockRejectedValue(new SourceUnavailableError('provider:anineko.to', 'ESOURCEOPEN'));
    const kaaWatch = jest.spyOn(kaa, 'watch').mockResolvedValue([
      { url: 'https://kaa.test/ep1.m3u8', type: 'hls', server: 'KAA', audio: 'sub' },
    ]);
    const t0 = Date.now();
    const result = await raceDirectWatch({
      context: TEST_CTX,
      episode: 1,
      audio: 'sub',
      enabledProviders: ['anineko', 'kaa'],
      preferredProvider: 'anineko' as DirectProviderId,
    });
    expect(result.provider).toBe('kaa');
    expect(kaaWatch).toHaveBeenCalled();
    expect(Date.now() - t0).toBeLessThan(HEDGE_DELAY_MS);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('still hedges to the next provider after HEDGE_DELAY_MS when the first hangs', async () => {
    jest.useFakeTimers();
    try {
      const anizone = getDirectProvider('anizone')!;
      const kaa = getDirectProvider('kaa')!;
      jest.spyOn(anizone, 'watch').mockImplementation(() => new Promise(() => {}));
      const kaaWatch = jest.spyOn(kaa, 'watch').mockResolvedValue([
        { url: 'https://kaa.test/ep1.m3u8', type: 'hls', server: 'KAA', audio: 'sub' },
      ]);
      const p = raceDirectWatch({ context: TEST_CTX, episode: 1, audio: 'sub', enabledProviders: ['anizone', 'kaa'] });
      await jest.advanceTimersByTimeAsync(HEDGE_DELAY_MS - 100);
      expect(kaaWatch).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(200);
      expect(kaaWatch).toHaveBeenCalled();
      expect((await p).provider).toBe('kaa');
    } finally {
      jest.useRealTimers();
    }
  });
  it('rejects with the list of providers it tried when none return a stream', async () => {
    jest.spyOn(getDirectProvider('anizone')!, 'watch').mockResolvedValue([]);
    jest.spyOn(getDirectProvider('kaa')!, 'watch').mockRejectedValue(new Error('boom'));
    const err = await raceDirectWatch({
      context: TEST_CTX,
      episode: 1,
      audio: 'sub',
      enabledProviders: ['anizone', 'kaa'],
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DirectRaceError);
    expect([...triedProvidersOf(err)].sort()).toEqual(['anizone', 'kaa']);
    expect(triedProvidersOf(new Error('other'))).toEqual([]);
  });
});
