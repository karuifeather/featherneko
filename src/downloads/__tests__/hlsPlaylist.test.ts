import {
  buildLocalHlsPlan,
  isSamePlanShape,
  masterHasExternalAudio,
  pickVariant,
  IOS_AES_HLS_MESSAGE,
  UnsupportedHlsError,
} from '@/downloads/hlsPlaylist';
import type { HlsVariant } from '@/components/player/hlsQuality';

const BASE = 'https://cdn.example.com/show/ep1/720/index.m3u8?token=abc';

describe('buildLocalHlsPlan', () => {
  it('rewrites segments, keys and init map to relative local names', () => {
    const text = [
      '#EXTM3U',
      '#EXT-X-VERSION:7',
      '#EXT-X-TARGETDURATION:6',
      '#EXT-X-MEDIA-SEQUENCE:12',
      '#EXT-X-MAP:URI="init.mp4"',
      '#EXT-X-KEY:METHOD=AES-128,URI="https://keys.example.com/k1",IV=0x01',
      '#EXTINF:6.0,',
      'seg1.m4s?sig=1',
      '#EXTINF:4.5,',
      '/abs/seg2.m4s',
      '#EXT-X-KEY:METHOD=AES-128,URI="../k2.bin"',
      '#EXTINF:5,',
      'https://other.example.com/seg3.ts',
      '#EXT-X-ENDLIST',
    ].join('\n');
    const plan = buildLocalHlsPlan(text, BASE);
    expect(plan.segmentCount).toBe(3);
    expect(plan.totalDuration).toBeCloseTo(15.5);
    expect(plan.resources).toEqual([
      { url: 'https://cdn.example.com/show/ep1/720/init.mp4', name: 'init_0.mp4', kind: 'map' },
      { url: 'https://keys.example.com/k1', name: 'key_0.key', kind: 'key' },
      { url: 'https://cdn.example.com/show/ep1/720/seg1.m4s?sig=1', name: 'seg_00001.m4s', kind: 'segment' },
      { url: 'https://cdn.example.com/abs/seg2.m4s', name: 'seg_00002.m4s', kind: 'segment' },
      { url: 'https://cdn.example.com/show/ep1/k2.bin', name: 'key_1.key', kind: 'key' },
      { url: 'https://other.example.com/seg3.ts', name: 'seg_00003.ts', kind: 'segment' },
    ]);
    const lines = plan.playlist.trim().split('\n');
    expect(lines).toContain('#EXT-X-MEDIA-SEQUENCE:12');
    expect(lines).toContain('#EXT-X-MAP:URI="init_0.mp4"');
    expect(lines).toContain('#EXT-X-KEY:METHOD=AES-128,URI="key_0.key",IV=0x01');
    expect(lines).toContain('#EXT-X-KEY:METHOD=AES-128,URI="key_1.key"');
    expect(lines).toContain('seg_00001.m4s');
    expect(lines.filter((l) => l === '#EXT-X-ENDLIST')).toHaveLength(1);
    expect(plan.playlist).not.toContain('http');
  });

  it('dedupes byte-range segments that share one file', () => {
    const text = [
      '#EXTM3U',
      '#EXTINF:4,',
      '#EXT-X-BYTERANGE:1000@0',
      'video.ts',
      '#EXTINF:4,',
      '#EXT-X-BYTERANGE:1000@1000',
      'video.ts',
    ].join('\n');
    const plan = buildLocalHlsPlan(text, BASE);
    expect(plan.segmentCount).toBe(2);
    expect(plan.resources).toHaveLength(1);
    expect(plan.playlist.match(/seg_00001\.ts/g)).toHaveLength(2);
    expect(plan.playlist).toContain('#EXT-X-BYTERANGE:1000@1000');
    // No ENDLIST in the source: the local copy gets one.
    expect(plan.playlist.trim().endsWith('#EXT-X-ENDLIST')).toBe(true);
  });

  it('keeps METHOD=NONE keys and drops low-latency part tags', () => {
    const text = [
      '#EXTM3U',
      '#EXT-X-KEY:METHOD=NONE',
      '#EXT-X-PART:DURATION=1,URI="p1.m4s"',
      '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="p2.m4s"',
      '#EXTINF:4,',
      'a.ts',
      '#EXT-X-ENDLIST',
    ].join('\n');
    const plan = buildLocalHlsPlan(text, BASE);
    expect(plan.playlist).toContain('#EXT-X-KEY:METHOD=NONE');
    expect(plan.playlist).not.toContain('PART');
    expect(plan.resources.map((r) => r.name)).toEqual(['seg_00001.ts']);
  });

  it('rejects DRM, master and empty playlists', () => {
    expect(() =>
      buildLocalHlsPlan('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x"\n#EXTINF:4,\na.ts', BASE)
    ).toThrow(UnsupportedHlsError);
    expect(() =>
      buildLocalHlsPlan(
        '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:4,\na.ts',
        BASE
      )
    ).toThrow(UnsupportedHlsError);
    expect(() => buildLocalHlsPlan('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n#EXTINF:1,\nx.m3u8', BASE)).toThrow(
      UnsupportedHlsError
    );
    expect(() => buildLocalHlsPlan('', BASE)).toThrow(UnsupportedHlsError);
  });
});

describe('pickVariant', () => {
  const v = (height: number): HlsVariant => ({ id: `${height}`, label: `${height}p`, url: `u${height}`, height, bandwidth: height });
  const variants = [v(1080), v(720), v(480)];
  it('returns best without a quality', () => expect(pickVariant(variants)?.height).toBe(1080));
  it('returns exact match', () => expect(pickVariant(variants, '720p')?.height).toBe(720));
  it('falls back to best below', () => expect(pickVariant(variants, '900p')?.height).toBe(720));
  it('falls back to lowest when all are above', () => expect(pickVariant(variants, '360p')?.height).toBe(480));
  it('handles empty list', () => expect(pickVariant([], '720p')).toBeNull());
});

describe('masterHasExternalAudio / isSamePlanShape', () => {
  it('detects audio renditions with their own URI', () => {
    expect(masterHasExternalAudio('#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="audio.m3u8"')).toBe(true);
    expect(masterHasExternalAudio('#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",URI="s.m3u8"')).toBe(false);
    expect(masterHasExternalAudio('#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="en"')).toBe(false);
  });
  it('compares plan shape', () => {
    expect(isSamePlanShape({ segmentCount: 3, totalDuration: 15 }, { segmentCount: 3, totalDuration: 15.2 })).toBe(true);
    expect(isSamePlanShape({ segmentCount: 3, totalDuration: 15 }, { segmentCount: 4, totalDuration: 15 })).toBe(false);
    expect(isSamePlanShape(null, { segmentCount: 3, totalDuration: 15 })).toBe(false);
  });
});

describe('buildLocalHlsPlan iOS options', () => {
  const clear = '#EXTM3U\n#EXTINF:4,\nhttps://cdn/a/1.jpg\n#EXTINF:4,\nhttps://cdn/a/2.ts\n#EXT-X-ENDLIST\n';
  const aes = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="https://cdn/k"\n#EXTINF:4,\nhttps://cdn/a/1.ts\n#EXT-X-ENDLIST\n';

  it('keeps AES-128 by default and refuses it when not allowed', () => {
    expect(buildLocalHlsPlan(aes, 'https://cdn/a/m.m3u8').resources.map((r) => r.kind)).toEqual(['key', 'segment']);
    expect(() => buildLocalHlsPlan(aes, 'https://cdn/a/m.m3u8', { allowAes128: false })).toThrow(IOS_AES_HLS_MESSAGE);
    expect(() => buildLocalHlsPlan(aes.replace('AES-128', 'NONE'), 'https://cdn/a/m.m3u8', { allowAes128: false })).not.toThrow();
  });

  it('renames disguised segments only when asked', () => {
    expect(buildLocalHlsPlan(clear, 'https://cdn/a/m.m3u8').resources.map((r) => r.name)).toEqual([
      'seg_00001.jpg',
      'seg_00002.ts',
    ]);
    expect(buildLocalHlsPlan(clear, 'https://cdn/a/m.m3u8', { mediaSegmentNames: true }).resources.map((r) => r.name)).toEqual([
      'seg_00001.ts',
      'seg_00002.ts',
    ]);
    const fmp4 = clear.replace('#EXTM3U\n', '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n');
    expect(buildLocalHlsPlan(fmp4, 'https://cdn/a/m.m3u8', { mediaSegmentNames: true }).resources.map((r) => r.name)).toEqual([
      'init_0.mp4',
      'seg_00001.m4s',
      'seg_00002.ts',
    ]);
  });
});
