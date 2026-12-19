import { parseSubtitleText, findActiveSubtitleText } from '../subtitles';

describe('subtitles utility', () => {
  it('parses WebVTT cues and strips markup tags', () => {
    const vtt = `WEBVTT

00:00:01.000 --> 00:00:03.500
<i>Hello</i> &amp; world!

00:04.000 --> 00:06.250
Second cue
`;
    const cues = parseSubtitleText(vtt, 'vtt');
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({ start: 1, end: 3.5, text: 'Hello & world!' });
    expect(cues[1]).toEqual({ start: 4, end: 6.25, text: 'Second cue' });

    expect(findActiveSubtitleText(cues, 0.5)).toBeNull();
    expect(findActiveSubtitleText(cues, 2.0)).toBe('Hello & world!');
    expect(findActiveSubtitleText(cues, 5.0)).toBe('Second cue');
  });

  it('parses SubRip (.srt) cues with comma timestamps', () => {
    const srt = `1
00:00:10,200 --> 00:00:12,800
Line one
Line two
`;
    const cues = parseSubtitleText(srt, 'srt');
    expect(cues).toEqual([
      { start: 10.2, end: 12.8, text: 'Line one\nLine two' },
    ]);
  });

  it('parses ASS/SSA Dialogue lines and strips override tags', () => {
    const ass = `[Script Info]
Title: Test

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:02.50,0:00:05.00,Default,,0,0,0,,{\\pos(100,200)}Hello\\NThere
`;
    const cues = parseSubtitleText(ass, 'ass');
    expect(cues).toEqual([{ start: 2.5, end: 5, text: 'Hello\nThere' }]);
  });
});
