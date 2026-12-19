import {
  clampSeek,
  findActiveSegment,
  segmentLabel,
  shouldShowNextEpisode,
  countdownRemaining,
  scrubTarget,
  volumeFromDrag,
  tapZone,
} from '../playerLogic';

const segs = [
  { type: 'op' as const, start: 60, end: 150 },
  { type: 'ed' as const, start: 1300, end: 1400 },
];

describe('playerLogic', () => {
  it('clampSeek clamps to range', () => {
    expect(clampSeek(-5, 100)).toBe(0);
    expect(clampSeek(150, 100)).toBe(100);
    expect(clampSeek(50, 0)).toBe(50);
    expect(clampSeek(NaN, 100)).toBe(0);
  });
  it('findActiveSegment is start-inclusive, end-exclusive', () => {
    expect(findActiveSegment(segs, 59.9)).toBeNull();
    expect(findActiveSegment(segs, 60)?.type).toBe('op');
    expect(findActiveSegment(segs, 150)).toBeNull();
    expect(findActiveSegment(segs, 1350)?.type).toBe('ed');
    expect(findActiveSegment(undefined, 10)).toBeNull();
  });
  it('labels', () => {
    expect(segmentLabel('op')).toBe('Skip Intro');
    expect(segmentLabel('mixed-op')).toBe('Skip Intro');
    expect(segmentLabel('recap')).toBe('Skip Recap');
    expect(segmentLabel('mixed-ed')).toBe('Skip Outro');
  });
  it('next episode visibility', () => {
    expect(shouldShowNextEpisode(false, null, 1390, 1400)).toBe(false);
    expect(shouldShowNextEpisode(true, segs[1], 1310, 1500)).toBe(true);
    expect(shouldShowNextEpisode(true, null, 1000, 1500)).toBe(false);
    expect(shouldShowNextEpisode(true, null, 1485, 1500)).toBe(true);
    expect(shouldShowNextEpisode(true, null, 0, 0)).toBe(false);
  });
  it('countdown', () => {
    expect(countdownRemaining(0, 0)).toBe(5);
    expect(countdownRemaining(0, 1)).toBe(5);
    expect(countdownRemaining(0, 1001)).toBe(4);
    expect(countdownRemaining(0, 5000)).toBe(0);
    expect(countdownRemaining(0, 9000)).toBe(0);
  });
  it('scrubTarget and volume', () => {
    expect(scrubTarget(100, 0, 400, 1400)).toBe(100);
    expect(scrubTarget(100, 400, 400, 1400)).toBe(340);
    expect(scrubTarget(10, -400, 400, 1400)).toBe(0);
    expect(volumeFromDrag(0.5, -80, 100)).toBe(1);
    expect(volumeFromDrag(0.5, 80, 100)).toBe(0);
  });
  it('tapZone', () => {
    expect(tapZone(10, 100)).toBe('left');
    expect(tapZone(50, 100)).toBe('center');
    expect(tapZone(90, 100)).toBe('right');
  });
});

describe('brightnessFromDrag', () => {
  it('clamps and follows drag direction', () => {
    const { brightnessFromDrag } = require('../playerLogic');
    expect(brightnessFromDrag(0.5, -80, 100)).toBe(1);
    expect(brightnessFromDrag(0.5, 200, 100)).toBe(0);
    expect(brightnessFromDrag(0.3, 10, 0)).toBe(0.3);
  });
});

describe('shouldSkipResumeSeek', () => {
  const { shouldSkipResumeSeek } = require('../playerLogic');
  it('skips tiny / missing / invalid resume positions', () => {
    expect(shouldSkipResumeSeek(0, 1500)).toBe(true);
    expect(shouldSkipResumeSeek(5, 1500)).toBe(true);
    expect(shouldSkipResumeSeek(undefined, 1500)).toBe(true);
    expect(shouldSkipResumeSeek(null, 0)).toBe(true);
    expect(shouldSkipResumeSeek(NaN, 1500)).toBe(true);
  });
  it('resumes mid-episode', () => {
    expect(shouldSkipResumeSeek(300, 1500)).toBe(false);
    expect(shouldSkipResumeSeek(6, 1500)).toBe(false);
  });
  it('resumes when duration is unknown (cannot judge the end)', () => {
    expect(shouldSkipResumeSeek(1469.9, 0)).toBe(false);
    expect(shouldSkipResumeSeek(1469.9, NaN)).toBe(false);
  });
  it('skips positions inside the end guard or beyond duration', () => {
    expect(shouldSkipResumeSeek(1556, 1560)).toBe(true);
    expect(shouldSkipResumeSeek(1560, 1560)).toBe(true);
    // Outgoing episode's end timestamp written into a shorter next episode.
    expect(shouldSkipResumeSeek(1560.018, 1420)).toBe(true);
  });
  it('skips positions that already count as completed', () => {
    // 1469.9 of 1560 is > 90% and within the last 90s.
    expect(shouldSkipResumeSeek(1469.9, 1560)).toBe(true);
    // Short clip: 90% rule only.
    expect(shouldSkipResumeSeek(95, 100)).toBe(true);
    expect(shouldSkipResumeSeek(80, 100)).toBe(false);
  });
});
