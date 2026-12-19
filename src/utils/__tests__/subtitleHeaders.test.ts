jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));

import { tracksToSubtitles } from '../direct/megaplay';
import { mergeSubtitles } from '../direct/race';
import type { DirectStream } from '../direct/types';
import { withSubtitleReferer } from '../../vault/playback/resolver';

describe('tracksToSubtitles', () => {
  it('keeps captions, drops thumbnail tracks, and adds the embed Referer', () => {
    const subs = tracksToSubtitles(
      [
        { file: 'https://cdn.test/en.vtt', label: 'English', kind: 'captions', default: true },
        { file: 'https://cdn.test/thumbs.vtt', kind: 'thumbnails' },
        { label: 'No file' },
      ],
      'https://megaplay.buzz'
    );
    expect(subs).toEqual([
      {
        url: 'https://cdn.test/en.vtt',
        label: 'English',
        srclang: 'en',
        default: true,
        headers: { Referer: 'https://megaplay.buzz/' },
      },
    ]);
  });
});

describe('mergeSubtitles', () => {
  const stream = (over: Partial<DirectStream>): DirectStream => ({
    url: 'https://s.test/a.m3u8',
    type: 'hls',
    server: 'S',
    audio: 'sub',
    ...over,
  });

  it('falls back to the stream Referer for subtitles without headers, keeps explicit headers', () => {
    const out = mergeSubtitles([
      stream({
        referer: 'https://flixcloud.cc/',
        subtitles: [
          { url: 'https://a.test/1.vtt', label: 'A', srclang: 'en' },
          { url: 'https://a.test/2.vtt', label: 'B', srclang: 'en', headers: { Referer: 'https://x/' } },
        ],
      }),
    ]);
    expect(out[0].headers).toEqual({ Referer: 'https://flixcloud.cc/' });
    expect(out[1].headers).toEqual({ Referer: 'https://x/' });
  });

  it('dedups by url across streams and leaves headers unset without a stream referer', () => {
    const sub = { url: 'https://a.test/1.vtt', label: 'A', srclang: 'en' };
    const out = mergeSubtitles([stream({ subtitles: [sub] }), stream({ subtitles: [sub] })]);
    expect(out).toHaveLength(1);
    expect(out[0].headers).toBeUndefined();
  });
});

describe('withSubtitleReferer', () => {
  const sub = { url: 'https://a.test/1.vtt', label: 'A', srclang: 'en' };
  it('uses the first source Referer (case-insensitive)', () => {
    const out = withSubtitleReferer(
      [sub],
      [
        { url: 'u1', type: 'hls', label: 'x', audio: 'sub' },
        { url: 'u2', type: 'hls', label: 'y', audio: 'sub', headers: { referer: 'https://h.test/' } },
      ]
    );
    expect(out[0].headers).toEqual({ Referer: 'https://h.test/' });
  });
  it('returns subtitles unchanged when no source has a Referer', () => {
    expect(withSubtitleReferer([sub], [{ url: 'u', type: 'hls', label: 'x', audio: 'sub' }])).toEqual([sub]);
  });
});
