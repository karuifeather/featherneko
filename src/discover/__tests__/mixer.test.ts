import { exploreRate, slotPattern, takeMixed, type Pools } from '../mixer';
import { cand } from '../testFixtures';

const pool = (source: 'rec' | 'taste' | 'explore', start: number, n: number) =>
  Array.from({ length: n }, (_, i) => cand(start + i, { source }));

describe('mixer', () => {
  it('explore rate falls with strength and surprise forces 60%', () => {
    expect(exploreRate(0, 'foryou')).toBeCloseTo(0.3);
    expect(exploreRate(1, 'foryou')).toBeCloseTo(0.12);
    expect(exploreRate(0.5, 'surprise')).toBe(0.6);
    expect(exploreRate(9, 'foryou')).toBeCloseTo(0.12); // clamped
  });

  it('slot pattern has 10 slots with the expected share per source', () => {
    const count = (p: string[], s: string) => p.filter((x) => x === s).length;
    const warm = slotPattern(0.12);
    expect(warm).toHaveLength(10);
    expect(count(warm, 'explore')).toBe(1);
    expect(count(warm, 'rec')).toBe(6); // round(9 * 0.65)
    expect(count(warm, 'taste')).toBe(3);
    const cold = slotPattern(0.3);
    expect(count(cold, 'explore')).toBe(3);
    const surprise = slotPattern(0.6);
    expect(count(surprise, 'explore')).toBe(6);
  });

  it('spreads explore slots instead of clumping them', () => {
    const p = slotPattern(0.3);
    const idx = p.map((s, i) => (s === 'explore' ? i : -1)).filter((i) => i >= 0);
    for (let i = 1; i < idx.length; i++) expect(idx[i] - idx[i - 1]).toBeGreaterThan(1);
  });

  it('takes by pattern across 100 cards', () => {
    const pools: Pools = { rec: pool('rec', 1000, 100), taste: pool('taste', 2000, 100), explore: pool('explore', 3000, 100) };
    const out = takeMixed(pools, 100, 0.12);
    const n = (s: string) => out.filter((c) => c.source === s).length;
    expect(out).toHaveLength(100);
    expect(n('explore')).toBe(10);
    expect(n('rec')).toBe(60);
    expect(n('taste')).toBe(30);
  });

  it('an empty source hands its slots to the next', () => {
    const pools: Pools = { rec: [], taste: pool('taste', 1, 20), explore: pool('explore', 100, 20) };
    const out = takeMixed(pools, 10, 0.12);
    expect(out).toHaveLength(10);
    expect(out.every((c) => c.source !== 'rec')).toBe(true);
  });

  it('returns fewer than requested when all pools run dry', () => {
    const pools: Pools = { rec: pool('rec', 1, 2), taste: [], explore: [] };
    expect(takeMixed(pools, 5, 0.3)).toHaveLength(2);
    expect(takeMixed({ rec: [], taste: [], explore: [] }, 5, 0.3)).toEqual([]);
  });
});

describe('surprise mix', () => {
  it('caps rec cards at ~30% even when explore runs dry', () => {
    const pools: Pools = { rec: pool('rec', 100, 20), taste: pool('taste', 200, 20), explore: pool('explore', 300, 2) };
    const out = takeMixed(pools, 10, 0.6, 0, { surprise: true });
    expect(out).toHaveLength(10);
    expect(out.filter((c) => c.source === 'rec').length).toBeLessThanOrEqual(3);
  });

  it('still uses rec when nothing else is left', () => {
    const pools: Pools = { rec: pool('rec', 100, 5), taste: [], explore: [] };
    expect(takeMixed(pools, 5, 0.6, 0, { surprise: true })).toHaveLength(5);
  });
});
