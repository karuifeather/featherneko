import {
  parseQualityHeight,
  orderSourcesByQuality,
  buildQualityOptions,
  parseQualityOptionId,
  HLS_AUTO_OPTION_ID,
  pickHlsVariantId,
} from '../streamQuality';

const q = (quality: string, isM3U8 = false) => ({ quality, isM3U8 });

describe('parseQualityHeight', () => {
  it('parses common labels', () => {
    expect(parseQualityHeight('1080p')).toBe(1080);
    expect(parseQualityHeight('Animegg · 360P')).toBe(360);
    expect(parseQualityHeight('720 p')).toBe(720);
    expect(parseQualityHeight('4K')).toBe(2160);
    expect(parseQualityHeight('720p60')).toBe(720);
    expect(parseQualityHeight('1080p_HD')).toBe(1080);
    expect(parseQualityHeight('mp4')).toBe(0);
  });
  it('returns 0 for unknown', () => {
    expect(parseQualityHeight('default')).toBe(0);
    expect(parseQualityHeight('auto')).toBe(0);
    expect(parseQualityHeight(undefined)).toBe(0);
  });
});

describe('orderSourcesByQuality', () => {
  const animegg = [q('360p'), q('480p'), q('720p'), q('1080p')];
  it('picks highest first when data saver is off', () => {
    expect(orderSourcesByQuality(animegg, false).map((s) => s.quality)).toEqual([
      '1080p',
      '720p',
      '480p',
      '360p',
    ]);
  });
  it('data saver picks the lowest at or above 480p, then walks down', () => {
    const shuffled = [q('720p'), q('360p'), q('1080p'), q('480p')];
    expect(orderSourcesByQuality(shuffled, true).map((s) => s.quality)).toEqual(['480p', '720p', '1080p', '360p']);
    expect(orderSourcesByQuality([q('360p'), q('720p')], true).map((s) => s.quality)).toEqual(['720p', '360p']);
    expect(orderSourcesByQuality([q('240p'), q('360p')], true).map((s) => s.quality)).toEqual(['360p', '240p']);
  });
  it('explicit preference wins over data saver: best at or below, then nearest above', () => {
    expect(orderSourcesByQuality(animegg, true, 720).map((s) => s.quality)).toEqual(['720p', '480p', '360p', '1080p']);
    expect(orderSourcesByQuality([q('480p'), q('1080p')], false, 720).map((s) => s.quality)).toEqual(['480p', '1080p']);
    expect(orderSourcesByQuality([q('1080p'), q('720p')], false, 360).map((s) => s.quality)).toEqual(['720p', '1080p']);
  });
  it('keeps unlabeled sources in place', () => {
    const mixed = [q('auto', true), q('360p'), q('default'), q('1080p')];
    expect(orderSourcesByQuality(mixed, false).map((s) => s.quality)).toEqual([
      'auto',
      '1080p',
      'default',
      '360p',
    ]);
  });
  it('is stable for equal heights and does not mutate input', () => {
    const a = { quality: '720p', id: 'a' };
    const b = { quality: '720p', id: 'b' };
    const input = [a, b];
    expect(orderSourcesByQuality(input, false)).toEqual([a, b]);
    expect(input).toEqual([a, b]);
  });
});

describe('buildQualityOptions', () => {
  it('lists every direct stream', () => {
    const { options, activeId } = buildQualityOptions({
      streams: [q('1080p'), q('720p'), q('default', true)],
      activeStreamIndex: 1,
      hlsVariants: [],
      activeHlsId: 'auto',
    });
    expect(options.map((o) => o.label)).toEqual(['1080p', '720p', 'default (HLS)']);
    expect(activeId).toBe('src:1');
  });
  it('expands the active HLS master into Auto + variants', () => {
    const { options, activeId } = buildQualityOptions({
      streams: [q('auto', true), q('360p')],
      activeStreamIndex: 0,
      hlsVariants: [
        { id: 'u1080', label: '1080p' },
        { id: 'u720', label: '720p' },
      ],
      activeHlsId: 'u720',
    });
    expect(options.map((o) => o.label)).toEqual(['Auto', '1080p', '720p', '360p']);
    expect(activeId).toBe('hls:u720');
  });
  it('falls back to HLS variants only when no stream list is given', () => {
    const { options, activeId } = buildQualityOptions({
      streams: [],
      activeStreamIndex: 0,
      hlsVariants: [
        { id: 'a', label: '1080p' },
        { id: 'b', label: '480p' },
      ],
      activeHlsId: 'auto',
    });
    expect(options).toHaveLength(3);
    expect(activeId).toBe(HLS_AUTO_OPTION_ID);
  });
});

describe('parseQualityOptionId', () => {
  it('round-trips ids', () => {
    expect(parseQualityOptionId('src:2')).toEqual({ kind: 'stream', index: 2 });
    expect(parseQualityOptionId('hls:auto')).toEqual({ kind: 'hls', variantId: 'auto' });
    expect(parseQualityOptionId('hls:https://x/a.m3u8')).toEqual({ kind: 'hls', variantId: 'https://x/a.m3u8' });
    expect(parseQualityOptionId('src:x')).toBeNull();
    expect(parseQualityOptionId('nope')).toBeNull();
  });
});

describe('pickHlsVariantId', () => {
  const vs = [
    { id: 'a', height: 1080 },
    { id: 'b', height: 720 },
    { id: 'c', height: 360 },
  ];
  it('is auto without an explicit preference', () => {
    expect(pickHlsVariantId(vs, 0)).toBe('auto');
  });
  it('picks best at or below the preference', () => {
    expect(pickHlsVariantId(vs, 720)).toBe('b');
    expect(pickHlsVariantId(vs, 900)).toBe('b');
    expect(pickHlsVariantId(vs, 2160)).toBe('a');
  });
  it('falls to nearest above when all are higher', () => {
    expect(pickHlsVariantId(vs, 240)).toBe('c');
  });
  it('is auto when heights are unknown', () => {
    expect(pickHlsVariantId([{ id: 'x', height: 0 }, { id: 'y', height: 0 }], 720)).toBe('auto');
  });
});
