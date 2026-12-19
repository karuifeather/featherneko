/**
 * Tests for policy engine resolution.
 */

import { resolvePolicy } from '../policyEngine';

describe('resolvePolicy', () => {
  it('resolves ANILIST_FEED with fixed TTLs', () => {
    const p = resolvePolicy('ANILIST_FEED');
    expect(p.namespace).toBe('ANILIST_FEED');
    expect(p.effectiveSoftTtlMs).toBe(24 * 60 * 60 * 1000);
    expect(p.effectiveHardTtlMs).toBe(30 * 24 * 60 * 60 * 1000);
  });

  it('resolves ANILIST_RECOMMENDATIONS with longer TTL for finished anime', () => {
    const finished = resolvePolicy('ANILIST_RECOMMENDATIONS', { isCompletedSeries: true });
    const airing = resolvePolicy('ANILIST_RECOMMENDATIONS', { isAiringSeries: true });
    expect(finished.effectiveSoftTtlMs).toBeGreaterThan(airing.effectiveSoftTtlMs);
  });

  it('returns default policy for unknown namespace', () => {
    const p = resolvePolicy('UNKNOWN_NS');
    expect(p.namespace).toBe('UNKNOWN_NS');
    expect(p.effectiveSoftTtlMs).toBeDefined();
    expect(p.effectiveHardTtlMs).toBeDefined();
  });

  it('frontier TTL applies without isAiringSeries (episodes-list passes only isFrontierPage)', () => {
    const p = resolvePolicy('KITSU_EPISODES_PAGE', { isFrontierPage: true, isCompletedSeries: false });
    expect(p.effectiveSoftTtlMs).toBe(6 * 60 * 60 * 1000);
    expect(p.effectiveImmutable).toBe(false);
  });

  it('immutability comes from context, not the base policy', () => {
    expect(resolvePolicy('KITSU_EPISODES_PAGE').effectiveImmutable).toBe(false);
    expect(resolvePolicy('KITSU_EPISODES_PAGE', { isCompletedSeries: true }).effectiveImmutable).toBe(true);
    expect(
      resolvePolicy('KITSU_EPISODES_PAGE', { isCompletedSeries: true, isFrontierPage: true }).effectiveImmutable
    ).toBe(true); // finished series has no frontier
    expect(resolvePolicy('ANILIST_CHARACTERS', { isCompletedSeries: true }).effectiveImmutable).toBe(false);
    expect(resolvePolicy('ANIME_MEDIA_STABLE', { isStableSegment: true }).effectiveImmutable).toBe(true);
  });
});
