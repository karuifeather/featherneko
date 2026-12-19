import { excludeLibraryShows, libraryMalIds } from '../filters';
import { cand } from '../testFixtures';

describe('library exclusion', () => {
  it('collects watchlist (any status), history and continue-watching ids', () => {
    const ids = libraryMalIds({
      watchlist: [{ malId: 1 }, { malId: 2 }],
      history: { '3': [1, 2] },
      continueWatching: [{ malId: 4 }],
    });
    expect([...ids].sort()).toEqual([1, 2, 3, 4]);
  });

  it('is empty for an empty library', () => {
    expect(libraryMalIds({ watchlist: [], history: {}, continueWatching: [] }).size).toBe(0);
  });

  it('drops only candidates whose show is in the library, keeping order', () => {
    const items = [cand(10), cand(11), cand(12)];
    const out = excludeLibraryShows(items, new Set([11]));
    expect(out.map((c) => c.card.malId)).toEqual([10, 12]);
    expect(items).toHaveLength(3);
  });

  it('keeps everything when nothing is in the library', () => {
    const items = [cand(1), cand(2)];
    expect(excludeLibraryShows(items, new Set())).toHaveLength(2);
  });
});
