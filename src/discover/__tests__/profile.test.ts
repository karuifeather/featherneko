import {
  applyDelta,
  buildImplicitVec,
  cardVector,
  combineProfile,
  cosine,
  decayFactor,
  decayWeights,
  HALF_LIFE_MS,
  normalizeVec,
  profileStrength,
  SIGNAL_DELTA,
  topGenres,
  updateSession,
  W_MAX,
  W_MIN,
} from '../profile';

describe('profile math', () => {
  it('applies deltas to genres at full value and to tags scaled by rank', () => {
    const g: Record<string, number> = {};
    const t: Record<string, number> = {};
    applyDelta(g, t, ['Action', 'Drama'], [['Time Loop', 80], ['Weak', 30]], 2);
    expect(g).toEqual({ Action: 2, Drama: 2 });
    expect(t['Time Loop']).toBeCloseTo(1.6);
    expect(t.Weak).toBeUndefined(); // rank < 50 ignored
  });

  it('tagsOnly leaves genres untouched (fast skips)', () => {
    const g: Record<string, number> = {};
    const t: Record<string, number> = {};
    applyDelta(g, t, ['Action'], [['Gore', 100]], -0.25, true);
    expect(g).toEqual({});
    expect(t.Gore).toBeCloseTo(-0.25);
  });

  it('clamps weights to [-5, 10]', () => {
    const g: Record<string, number> = { A: 9.5, B: -4.8 };
    applyDelta(g, {}, ['A'], [], 3);
    applyDelta(g, {}, ['B'], [], -3);
    expect(g.A).toBe(W_MAX);
    expect(g.B).toBe(W_MIN);
  });

  it('halves weights after one half-life and prunes near-zero keys', () => {
    expect(decayFactor(HALF_LIFE_MS)).toBeCloseTo(0.5);
    expect(decayFactor(-5)).toBe(1);
    const w = { A: 4, B: 0.06 };
    decayWeights(w, 0.5);
    expect(w.A).toBeCloseTo(2);
    expect(w.B).toBeUndefined(); // 0.03 < 0.05
  });

  it('card vectors drop low-rank tags', () => {
    const v = cardVector({ genres: ['Action'], tags: [{ name: 'A', rank: 90 }, { name: 'B', rank: 10 }] });
    expect(v).toEqual({ 'g:Action': 1, 't:A': 0.9 });
  });

  it('cosine is 0 for empty profile and higher for matching genres', () => {
    expect(cosine({}, { 'g:Action': 1 })).toBe(0);
    const p = { 'g:Action': 1, 'g:Drama': 0.2 };
    expect(cosine(p, { 'g:Action': 1 })).toBeGreaterThan(cosine(p, { 'g:Drama': 1 }));
    expect(cosine(p, { 'g:Romance': 1 })).toBe(0);
  });

  it('builds an implicit vector from weighted library items', () => {
    const v = buildImplicitVec([
      { genres: ['Action'], tags: [], weight: 3 },
      { genres: ['Action', 'Drama'], tags: [], weight: 1 },
      { genres: ['Horror'], tags: [], weight: -1.5 },
    ]);
    expect(v['g:Action']).toBe(4);
    expect(v['g:Drama']).toBe(1);
    expect(v['g:Horror']).toBe(-1.5);
  });

  it('combineProfile boosts seed genres and mixes the session vector at half weight', () => {
    const p = combineProfile({
      implicit: {},
      explicit: { 'g:Action': 2 },
      seedGenres: ['Romance'],
      session: { 'g:Action': 1 },
    });
    expect(Object.keys(p).sort()).toEqual(['g:Action', 'g:Romance']);
    expect(p['g:Romance']).toBe(1); // normalized 2/2
    expect(p['g:Action']).toBeCloseTo(1 + 0.5 * 1); // 2/2 + session*0.5 -- normalized peak is 1 for both
  });

  it('normalizeVec scales to peak 1 and handles empty', () => {
    expect(normalizeVec({})).toEqual({});
    expect(normalizeVec({ a: -4, b: 2 })).toEqual({ a: -1, b: 0.5 });
  });

  it('strength saturates at 15 signals', () => {
    expect(profileStrength(0, 0)).toBe(0);
    expect(profileStrength(5, 5)).toBeCloseTo(10 / 15);
    expect(profileStrength(20, 20)).toBe(1);
  });

  it('topGenres returns only positive genres, strongest first', () => {
    expect(topGenres({ 'g:A': 1, 'g:B': 3, 'g:C': -2, 't:X': 9 }, 5)).toEqual(['B', 'A']);
  });

  it('session vector decays and accumulates', () => {
    const card = { genres: ['Action'], tags: [] };
    let s = updateSession({}, card, SIGNAL_DELTA.like);
    const first = s['g:Action'];
    expect(first).toBeGreaterThan(0);
    s = updateSession(s, { genres: ['Drama'], tags: [] }, SIGNAL_DELTA.like);
    expect(s['g:Action']).toBeLessThan(first);
    expect(s['g:Drama']).toBeGreaterThan(0);
  });
});
