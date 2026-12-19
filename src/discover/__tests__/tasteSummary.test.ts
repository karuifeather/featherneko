import { summarizeTaste, tasteParts } from '../tasteSummary';
import { combineProfile, profileStrength } from '../profile';

const taste = {
  genreW: { Action: 4, Horror: -2, Ecchi: 3 },
  tagW: { Isekai: 2 },
  seedGenres: ['Comedy', 'Ecchi'],
  events: {
    '1': { k: 'like' as const, at: 1, g: ['Action'], t: [] as [string, number][] },
    '2': { k: 'nope' as const, at: 2, g: ['Horror'], t: [] as [string, number][] },
    '3': { k: 'like' as const, at: 3, g: ['Ecchi'], t: [] as [string, number][] },
  },
};
const implicitVec = { 'g:Drama': 3, 'g:Action': 1 };

describe('summarizeTaste', () => {
  it('uses the same profile and strength as the feed (minus session)', () => {
    const { explicit, positives } = tasteParts(taste);
    const s = summarizeTaste({ taste, implicitVec, implicitCount: 2, mature: true });
    expect(s.profile).toEqual(combineProfile({ implicit: implicitVec, explicit, seedGenres: taste.seedGenres, session: {} }));
    expect(s.strength).toBe(profileStrength(positives, 2));
  });

  it('ranks liked and disliked genres and attributes sources', () => {
    const s = summarizeTaste({ taste, implicitVec, implicitCount: 2, mature: true });
    expect(s.likedGenres[0].name).toBe('Action');
    expect(s.likedGenres[0].weight).toBeCloseTo(1);
    expect(s.likedGenres[0].fromActions).toBe(4);
    expect(s.likedGenres[0].fromLibrary).toBe(1);
    expect(s.likedGenres.find((r) => r.name === 'Comedy')?.fromPicks).toBe(2);
    expect(s.dislikedGenres.map((r) => r.name)).toEqual(['Horror']);
    expect(s.likedTags.map((r) => r.name)).toEqual(['Isekai']);
    expect(s.counts).toMatchObject({ likes: 2, nopes: 1, library: 2 });
  });

  it('hides Ecchi everywhere when mature content is off', () => {
    const s = summarizeTaste({ taste, implicitVec, implicitCount: 2, mature: false });
    expect(s.likedGenres.some((r) => r.name === 'Ecchi')).toBe(false);
    expect(s.seedGenres).toEqual(['Comedy']);
    expect(s.counts.likes).toBe(1);
  });
});
