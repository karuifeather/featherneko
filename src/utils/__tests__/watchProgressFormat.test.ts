import {
  progressFraction,
  formatTimeLeft,
  formatLastWatched,
  NOMINAL_EPISODE_DURATION_SEC,
} from '../watchProgressFormat';

describe('progressFraction', () => {
  it('uses the real duration when known', () => {
    expect(progressFraction(600, 1200)).toBe(0.5);
  });
  it('falls back to the nominal length', () => {
    expect(progressFraction(NOMINAL_EPISODE_DURATION_SEC / 2, 0)).toBe(0.5);
  });
  it('clamps and handles missing progress', () => {
    expect(progressFraction(5000, 1200)).toBe(1);
    expect(progressFraction(undefined, 1200)).toBe(0);
  });
});

describe('formatTimeLeft', () => {
  it('formats minutes, seconds and hours', () => {
    expect(formatTimeLeft(544, 1444)).toBe('15m left');
    expect(formatTimeLeft(1400, 1430)).toBe('30s left');
    expect(formatTimeLeft(0, 5400)).toBe('1h 30m left');
    expect(formatTimeLeft(0, 3600)).toBe('1h left');
  });
  it('returns null when unknown or finished', () => {
    expect(formatTimeLeft(100, 0)).toBeNull();
    expect(formatTimeLeft(1500, 1440)).toBeNull();
  });
});

describe('formatLastWatched', () => {
  const now = new Date(2026, 11, 17, 12, 0, 0).getTime();
  it('formats relative times', () => {
    expect(formatLastWatched(now - 20_000, now)).toBe('Just now');
    expect(formatLastWatched(now - 5 * 60_000, now)).toBe('5m ago');
    expect(formatLastWatched(now - 3 * 3_600_000, now)).toBe('3h ago');
    expect(formatLastWatched(now - 30 * 3_600_000, now)).toBe('Yesterday');
    expect(formatLastWatched(now - 4 * 86_400_000, now)).toBe('4d ago');
  });
  it('falls back to a date', () => {
    expect(formatLastWatched(new Date(2026, 9, 3).getTime(), now)).toBe('Oct 3');
    expect(formatLastWatched(new Date(2025, 0, 9).getTime(), now)).toBe('Jan 9, 2025');
    expect(formatLastWatched(undefined, now)).toBeNull();
  });
});
