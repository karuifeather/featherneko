import {
  lastPageSoftTtlMs,
  newestPostTime,
  jikanListSoftExpiresAt,
  negativeBackoffMs,
  nextNegativeRecord,
  isNegativeActive,
  episodeNotYetDiscussable,
  lookupEpisodeTopic,
} from '../ttl';

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = 1_800_000_000_000;

describe('lastPageSoftTtlMs', () => {
  it('is clamp(age/10, 6h, 7d)', () => {
    expect(lastPageSoftTtlMs(NOW - 10 * MIN, NOW)).toBe(6 * HOUR); // clamped up
    expect(lastPageSoftTtlMs(NOW - 100 * HOUR, NOW)).toBe(10 * HOUR);
    expect(lastPageSoftTtlMs(NOW - 5000 * HOUR, NOW)).toBe(7 * 24 * HOUR); // clamped down
  });
  it('falls back to 6h with no timestamp', () => {
    expect(lastPageSoftTtlMs(null, NOW)).toBe(6 * HOUR);
  });
  it('caps at 6h while an episode thread is within 48h of airing', () => {
    expect(lastPageSoftTtlMs(NOW - 100 * HOUR, NOW, NOW - 10 * HOUR)).toBe(6 * HOUR);
    expect(lastPageSoftTtlMs(NOW - 100 * HOUR, NOW, NOW - 60 * HOUR)).toBe(10 * HOUR);
  });
});

it('newestPostTime picks the max created_at', () => {
  expect(
    newestPostTime([
      { created_at: '2026-01-01T00:00:00Z' },
      { created_at: '2026-03-01T00:00:00Z' },
      { created_at: 'garbage' },
    ])
  ).toBe(Date.parse('2026-03-01T00:00:00Z'));
  expect(newestPostTime([])).toBeNull();
});

describe('jikanListSoftExpiresAt', () => {
  it('floors at 7d, honours a later Expires, caps at 14d', () => {
    expect(jikanListSoftExpiresAt(NOW, undefined)).toBe(NOW + 7 * 24 * HOUR);
    expect(jikanListSoftExpiresAt(NOW, NOW + 6 * HOUR)).toBe(NOW + 7 * 24 * HOUR);
    expect(jikanListSoftExpiresAt(NOW, NOW + 10 * 24 * HOUR)).toBe(NOW + 10 * 24 * HOUR);
    expect(jikanListSoftExpiresAt(NOW, NOW + 30 * 24 * HOUR)).toBe(NOW + 14 * 24 * HOUR);
  });
});

describe('negative backoff', () => {
  it('1h, 6h, 24h then stays at 24h', () => {
    expect([1, 2, 3, 4, 9].map(negativeBackoffMs)).toEqual([HOUR, 6 * HOUR, 24 * HOUR, 24 * HOUR, 24 * HOUR]);
  });
  it('records escalate and expire', () => {
    const r1 = nextNegativeRecord(null, NOW);
    expect(r1).toEqual({ attempts: 1, retryAt: NOW + HOUR });
    const r2 = nextNegativeRecord(r1, NOW + HOUR);
    expect(r2.attempts).toBe(2);
    expect(isNegativeActive(r1, NOW + 30 * MIN)).toBe(true);
    expect(isNegativeActive(r1, NOW + HOUR)).toBe(false);
    expect(isNegativeActive(null, NOW)).toBe(false);
  });
});

describe('episodeNotYetDiscussable', () => {
  it('skips unaired / just-aired episodes only when a hint exists', () => {
    expect(episodeNotYetDiscussable(undefined, NOW)).toBe(false);
    expect(episodeNotYetDiscussable((NOW + HOUR) / 1000, NOW)).toBe(true);
    expect(episodeNotYetDiscussable((NOW - HOUR) / 1000, NOW)).toBe(true); // topic not created yet
    expect(episodeNotYetDiscussable((NOW - 5 * HOUR) / 1000, NOW)).toBe(false);
  });
});

it('lookupEpisodeTopic', () => {
  expect(lookupEpisodeTopic({ 3: 99 }, 3)).toBe(99);
  expect(lookupEpisodeTopic({ 3: 99 }, 4)).toBeNull();
  expect(lookupEpisodeTopic(null, 4)).toBeNull();
});
