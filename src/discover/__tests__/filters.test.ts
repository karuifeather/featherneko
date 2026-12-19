import { filterCandidates, rejectReason, SKIP_COOLDOWN_MS, type FilterContext } from '../filters';
import { card, cand } from '../testFixtures';

const base = (over: Partial<FilterContext> = {}): FilterContext => ({
  mature: false,
  owned: new Set(),
  started: new Set(),
  nope: new Set(),
  seen: new Set(),
  skippedAt: {},
  now: 1_000_000_000_000,
  ...over,
});

describe('candidate filters', () => {
  it('drops mature (Ecchi) titles unless mature content is on', () => {
    const c = card(1, { genres: ['Comedy', 'Ecchi'] });
    expect(rejectReason(c, base())).toBe('mature');
    expect(rejectReason(c, base({ mature: true }))).toBeNull();
  });

  it('drops owned (even hidden), nope and seen items', () => {
    expect(rejectReason(card(1), base({ owned: new Set([1]) }))).toBe('owned');
    expect(rejectReason(card(2), base({ nope: new Set([2]) }))).toBe('nope');
    expect(rejectReason(card(3), base({ seen: new Set([3]) }))).toBe('seen');
  });

  it('honors the 14 day skip cooldown, and relaxSeen ignores seen/skipped but never nope', () => {
    const now = 1_000_000_000_000;
    const recent = base({ skippedAt: { '4': now - 1000 }, now });
    expect(rejectReason(card(4), recent)).toBe('skipped');
    const old = base({ skippedAt: { '4': now - SKIP_COOLDOWN_MS - 1 }, now });
    expect(rejectReason(card(4), old)).toBeNull();
    const relaxed = base({ skippedAt: { '4': now - 1000 }, seen: new Set([4]), nope: new Set([5]), relaxSeen: true, now });
    expect(rejectReason(card(4), relaxed)).toBeNull();
    expect(rejectReason(card(5), relaxed)).toBe('nope');
  });

  it('drops sequels whose prequel was never started', () => {
    const s = card(10, { prequelMalIds: [9] });
    expect(rejectReason(s, base())).toBe('unstarted-sequel');
    expect(rejectReason(s, base({ started: new Set([9]) }))).toBeNull();
    expect(rejectReason(card(11), base())).toBeNull();
  });

  it('dedupes by malId, first wins', () => {
    const a = cand(1, { source: 'rec' });
    const b = cand(1, { source: 'taste' });
    const out = filterCandidates([a, b, cand(2)], base());
    expect(out.map((c) => c.card.malId)).toEqual([1, 2]);
    expect(out[0].source).toBe('rec');
  });
});
