import { mulberry32 } from '../rng';
import { applyHardRules, featureSet, jaccard, rankCandidates, reasonFor, scoreCandidate } from '../ranker';
import { cand } from '../testFixtures';

const zeroRng = () => 0;
const ctx = (profile = {}, nopeSets: Set<string>[] = []) => ({ profile, rng: zeroRng, nopeSets });

describe('ranker', () => {
  it('prefers candidates matching the profile', () => {
    const profile = { 'g:Drama': 1 };
    const a = cand(1, {}, { genres: ['Drama'] });
    const b = cand(2, {}, { genres: ['Sports'] });
    const [first] = rankCandidates([b, a], ctx(profile));
    expect(first.c.card.malId).toBe(1);
  });

  it('boosts shows recommended by several seeds', () => {
    const one = cand(1, { source: 'rec', recRating: 20, seedCount: 1 });
    const many = cand(2, { source: 'rec', recRating: 20, seedCount: 3 });
    expect(scoreCandidate(many, ctx()).recSupport).toBeGreaterThan(scoreCandidate(one, ctx()).recSupport);
  });

  it('penalizes similarity to recent not-interested items', () => {
    const c = cand(1, {}, { genres: ['Horror', 'Gore'] });
    const nope = featureSet(cand(9, {}, { genres: ['Horror', 'Gore'] }));
    const clean = scoreCandidate(c, ctx());
    const penalized = scoreCandidate(c, ctx({}, [nope]));
    expect(penalized.total).toBeLessThan(clean.total - 0.5);
  });

  it('jaccard handles empty and partial overlap', () => {
    expect(jaccard(new Set(), new Set(['a']))).toBe(0);
    expect(jaccard(new Set(['a', 'b']), new Set(['b', 'c']))).toBeCloseTo(1 / 3);
  });

  it('is deterministic for a seeded rng', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('labels reasons honestly by source', () => {
    expect(reasonFor(cand(1, { source: 'rec', seedTitle: 'Frieren' })).label).toBe('Because you liked Frieren');
    expect(reasonFor(cand(2, { source: 'taste', poolGenre: 'Mystery' })).label).toBe('Popular in Mystery');
    expect(reasonFor(cand(3, { source: 'explore', flavor: 'gem' })).label).toBe('Hidden gem');
    expect(reasonFor(cand(4, { source: 'explore', flavor: 'wild' }), 'surprise').label).toBe('Surprise pick');
    expect(reasonFor(cand(5, { source: 'explore', flavor: 'trending' })).label).toBe('Trending now');
  });

  describe('hard diversity rules', () => {
    it('never puts two cards from the same seed adjacent when avoidable', () => {
      const list = [
        cand(1, { source: 'rec', seedMalId: 7 }, { genres: ['A'] }),
        cand(2, { source: 'rec', seedMalId: 7 }, { genres: ['B'] }),
        cand(3, { source: 'rec', seedMalId: 8 }, { genres: ['C'] }),
      ];
      const out = applyHardRules(list, []);
      for (let i = 1; i < out.length; i++) {
        expect(out[i].seedMalId === out[i - 1].seedMalId).toBe(false);
      }
    });

    it('caps the same primary genre at 2 in any window of 5', () => {
      // Two genres can never satisfy "<= 2 per 5", so use three.
      const gs = ['Action', 'Drama', 'Comedy'];
      const list = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => cand(i, {}, { genres: [gs[Math.floor((i - 1) / 3)]] }));
      const out = applyHardRules(list, []);
      for (let i = 0; i + 5 <= out.length; i++) {
        const w = out.slice(i, i + 5).filter((c) => c.card.genres[0] === 'Action').length;
        expect(w).toBeLessThanOrEqual(2);
      }
    });

    it('does not stall when every candidate violates a rule', () => {
      const list = [1, 2, 3].map((i) => cand(i, {}, { genres: ['Action'] }));
      expect(applyHardRules(list, []).map((c) => c.card.malId).sort()).toEqual([1, 2, 3]);
    });

    it('respects recently shown cards across batch boundaries', () => {
      const recent = [cand(90, { seedMalId: 7 }), cand(91, { seedMalId: 7 })].slice(0, 1);
      const out = applyHardRules([cand(1, { seedMalId: 7 }), cand(2, { seedMalId: 8 })], recent);
      expect(out[0].card.malId).toBe(2);
    });
  });
});
