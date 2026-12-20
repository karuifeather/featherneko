import {
  buildSourceHealthSummary,
  describeProviderFailure,
  formatSourceRowDetail,
  readSourceHealth,
  selectMetadataHealth,
  sourceStatusOf,
  toSourceHealthRow,
} from '../source/sourceHealthView';
import { markFailure, markRateLimited, markSuccess, resetSourceHealth } from '../source/sourceHealth';
import type { NetSource } from '../source/sourceConfig';
import type { SourceHealth } from '../types';

const NOW = 1_800_000_000_000;

const snap = (source: NetSource, health: SourceHealth, extra: Partial<{ lastFailure: number; openUntil: number; rateLimitedUntil: number }> = {}) => ({
  source,
  health,
  circuit: health === 'open' ? ('open' as const) : ('closed' as const),
  lastFailure: extra.lastFailure ?? 0,
  openUntil: extra.openUntil ?? 0,
  rateLimitedUntil: extra.rateLimitedUntil ?? 0,
});

describe('sourceStatusOf', () => {
  it('maps health to ok / degraded / down', () => {
    expect(sourceStatusOf('healthy')).toBe('ok');
    expect(sourceStatusOf('degraded')).toBe('degraded');
    expect(sourceStatusOf('rate_limited')).toBe('degraded');
    expect(sourceStatusOf('open')).toBe('down');
  });
});

describe('toSourceHealthRow', () => {
  it('reports when an open circuit or rate limit lifts', () => {
    expect(toSourceHealthRow(snap('anilist', 'open', { openUntil: NOW + 60_000 }), NOW).retryAt).toBe(NOW + 60_000);
    expect(toSourceHealthRow(snap('jikan', 'rate_limited', { rateLimitedUntil: NOW + 5_000 }), NOW).retryAt).toBe(NOW + 5_000);
    expect(toSourceHealthRow(snap('kitsu', 'healthy', { rateLimitedUntil: NOW - 1 }), NOW).retryAt).toBe(0);
  });

  it('labels provider hosts by host unless a label function is given', () => {
    expect(toSourceHealthRow(snap('provider:anizone.to', 'healthy'), NOW).label).toBe('anizone.to');
    expect(toSourceHealthRow(snap('provider:anizone.to', 'healthy'), NOW, () => 'AniZone').label).toBe('AniZone');
  });
});

describe('selectMetadataHealth', () => {
  const rows = (anilist: SourceHealth, jikan: SourceHealth = 'healthy', kitsu: SourceHealth = 'healthy') =>
    buildSourceHealthSummary([snap('anilist', anilist), snap('jikan', jikan), snap('kitsu', kitsu)], NOW).rows;

  it('is quiet while AniList is ok', () => {
    expect(selectMetadataHealth(rows('healthy'))).toMatchObject({ degraded: false, message: null });
  });

  it('names the fallbacks that are still up', () => {
    expect(selectMetadataHealth(rows('open')).message).toBe('AniList is unavailable. Showing data from Jikan / Kitsu and cache.');
    expect(selectMetadataHealth(rows('degraded', 'open')).message).toBe('AniList is having trouble. Showing data from Kitsu and cache.');
  });

  it('falls back to cache when every metadata source is down', () => {
    expect(selectMetadataHealth(rows('open', 'open', 'open')).message).toBe('AniList is unavailable. Showing cached data.');
  });
});

describe('buildSourceHealthSummary', () => {
  it('orders core sources first and hides aggregate / local sources', () => {
    const s = buildSourceHealthSummary(
      [snap('provider:b.test', 'healthy'), snap('provider', 'healthy'), snap('kitsu', 'healthy'), snap('anilist', 'healthy'), snap('local', 'healthy')],
      NOW
    );
    expect(s.rows.map((r) => r.source)).toEqual(['anilist', 'kitsu', 'provider:b.test']);
  });
});

describe('describeProviderFailure', () => {
  it('lists tried providers and the ones that are down or degraded', () => {
    expect(describeProviderFailure([])).toBeNull();
    expect(describeProviderFailure([{ name: 'AniNeko' }])).toBe('Tried AniNeko.');
    expect(
      describeProviderFailure([
        { name: 'AniNeko', status: 'ok' },
        { name: 'AniZone', status: 'down' },
        { name: 'KickAssAnime', status: 'degraded' },
      ])
    ).toBe('Tried AniNeko, AniZone and KickAssAnime. Currently down: AniZone. Having trouble: KickAssAnime.');
  });
});

describe('formatSourceRowDetail', () => {
  it('describes failures and retry time', () => {
    const clean = toSourceHealthRow(snap('anilist', 'healthy'), NOW);
    expect(formatSourceRowDetail(clean, NOW)).toBe('No failures');
    const down = toSourceHealthRow(snap('anilist', 'open', { lastFailure: NOW - 180_000, openUntil: NOW + 45_000 }), NOW);
    expect(formatSourceRowDetail(down, NOW)).toBe('Last failure 3 min ago · retry in 45s');
  });
});

describe('readSourceHealth (live state)', () => {
  beforeEach(() => resetSourceHealth());

  it('reflects circuit breaker state and includes provider hosts seen this session', () => {
    const timeout = Object.assign(new Error('timeout'), { code: 'ECONNABORTED' });
    markFailure('anilist', timeout);
    markFailure('anilist', timeout);
    markSuccess('provider:anizone.to');
    markRateLimited('jikan', 30_000);
    const s = readSourceHealth();
    const by = Object.fromEntries(s.rows.map((r) => [r.source, r.status]));
    expect(by.anilist).toBe('down');
    expect(by.jikan).toBe('degraded');
    expect(by.kitsu).toBe('ok');
    expect(by['provider:anizone.to']).toBe('ok');
    expect(s.metadata.message).toBe('AniList is unavailable. Showing data from Jikan / Kitsu and cache.');
  });
});
