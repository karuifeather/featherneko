import {
  classifyTap,
  scrubberXToTime,
  shouldShowManualIntroSkip,
  playingStateFromNative,
  DOUBLE_TAP_MS,
  type TapState,
} from '../playerLogic';

const fresh: TapState = { lastTapAt: 0, lastZone: 'center', multiUntil: 0 };

describe('classifyTap', () => {
  it('reports a first tap as single immediately', () => {
    const r = classifyTap(fresh, 10_000, 'center');
    expect(r.kind).toBe('single');
    expect(r.next.lastTapAt).toBe(10_000);
  });
  it('detects a double tap in the same zone within the window', () => {
    const first = classifyTap(fresh, 10_000, 'right');
    const second = classifyTap(first.next, 10_000 + DOUBLE_TAP_MS - 50, 'right');
    expect(second.kind).toBe('double');
    expect(second.next.multiUntil).toBeGreaterThan(10_000);
  });
  it('keeps seeking on further side taps inside the multi-tap window', () => {
    const a = classifyTap(fresh, 0 + 10_000, 'left');
    const b = classifyTap(a.next, 10_200, 'left');
    const c = classifyTap(b.next, 10_600, 'left');
    expect(c.kind).toBe('double');
  });
  it('treats a tap in another zone or after the window as single', () => {
    const a = classifyTap(fresh, 10_000, 'left');
    expect(classifyTap(a.next, 10_100, 'right').kind).toBe('single');
    expect(classifyTap(a.next, 10_000 + DOUBLE_TAP_MS + 1, 'left').kind).toBe('single');
  });
  it('does not chain center double taps', () => {
    const a = classifyTap(fresh, 10_000, 'center');
    const b = classifyTap(a.next, 10_100, 'center');
    expect(b.kind).toBe('double');
    expect(classifyTap(b.next, 10_200, 'center').kind).toBe('single');
  });
});

describe('scrubberXToTime', () => {
  it('maps and clamps', () => {
    expect(scrubberXToTime(50, 100, 1000)).toBe(500);
    expect(scrubberXToTime(-10, 100, 1000)).toBe(0);
    expect(scrubberXToTime(150, 100, 1000)).toBe(1000);
    expect(scrubberXToTime(50, 0, 1000)).toBe(0);
  });
});

describe('shouldShowManualIntroSkip', () => {
  const base = {
    segments: [] as { type: 'op' | 'ed'; start: number; end: number }[],
    segmentsResolved: true,
    currentTime: 30,
    duration: 1440,
    dismissed: false,
  };
  it('shows near the start when AniSkip has no intro', () => {
    expect(shouldShowManualIntroSkip(base)).toBe(true);
  });
  it('hides while AniSkip is loading, after dismissal, or when an OP exists', () => {
    expect(shouldShowManualIntroSkip({ ...base, segmentsResolved: false })).toBe(false);
    expect(shouldShowManualIntroSkip({ ...base, dismissed: true })).toBe(false);
    expect(
      shouldShowManualIntroSkip({ ...base, segments: [{ type: 'op', start: 90, end: 180 }] })
    ).toBe(false);
  });
  it('still shows when only an outro segment is known', () => {
    expect(
      shouldShowManualIntroSkip({ ...base, segments: [{ type: 'ed', start: 1300, end: 1390 }] })
    ).toBe(true);
  });
  it('hides outside the opening window or for short videos', () => {
    expect(shouldShowManualIntroSkip({ ...base, currentTime: 1 })).toBe(false);
    expect(shouldShowManualIntroSkip({ ...base, currentTime: 400 })).toBe(false);
    expect(shouldShowManualIntroSkip({ ...base, duration: 300 })).toBe(false);
    expect(shouldShowManualIntroSkip({ ...base, duration: 0 })).toBe(false);
  });
});

describe('playingStateFromNative', () => {
  it('shows playing whenever the native player is playing', () => {
    expect(playingStateFromNative(true, 'readyToPlay')).toBe(true);
    expect(playingStateFromNative(true, 'loading')).toBe(true);
  });
  it('keeps the playing state while rebuffering so the centre button still pauses', () => {
    expect(playingStateFromNative(false, 'loading')).toBeNull();
  });
  it('reports a real pause (user, hardware key, end, error) as paused', () => {
    expect(playingStateFromNative(false, 'readyToPlay')).toBe(false);
    expect(playingStateFromNative(false, 'idle')).toBe(false);
    expect(playingStateFromNative(false, 'error')).toBe(false);
    expect(playingStateFromNative(false, undefined)).toBe(false);
  });
});
