jest.mock('@reduxjs/toolkit', () => ({
  createSlice: ({ name, initialState, reducers }: any) => {
    const actions: Record<string, any> = {};
    Object.keys(reducers).forEach((k) => {
      actions[k] = (payload?: unknown) => ({ type: `${name}/${k}`, payload });
    });
    const reducer = (state: any = initialState, action: any) => {
      const key = String(action.type).split('/')[1];
      if (!reducers[key]) return state;
      const draft = JSON.parse(JSON.stringify(state));
      const out = reducers[key](draft, action);
      return out === undefined ? draft : out;
    };
    return { actions, reducer };
  },
}));

import reducer, {
  EVENTS_CAP,
  NOPE_CAP,
  initialTasteState,
  markSeedsUsed,
  recordAction,
  recordImpressions,
  resetSkips,
  resetTaste,
  setCursor,
  setSeedGenres,
  undoAction,
  type ActionPayload,
} from '../tasteSlice';

const pl = (malId: number, kind: ActionPayload['kind'], now = 1000): ActionPayload => ({
  malId,
  kind,
  genres: ['Action'],
  tags: [['Time Loop', 80]],
  now,
});

describe('tasteSlice', () => {
  it('seeds genres (deduped) and marks the picker done', () => {
    const s = reducer(undefined, setSeedGenres(['A', 'B', 'A', 'C']));
    expect(s.seedGenres).toEqual(['A', 'B', 'C']);
    expect(s.pickerDone).toBe(true);
  });

  it('like raises genre and tag weights; undo restores them', () => {
    let s = reducer(undefined, recordAction(pl(1, 'like')));
    expect(s.genreW.Action).toBe(3);
    expect(s.tagW['Time Loop']).toBeCloseTo(2.4);
    expect(s.events['1'].k).toBe('like');
    s = reducer(s, undoAction(pl(1, 'like')));
    expect(s.genreW.Action).toBeCloseTo(0);
    expect(s.events['1']).toBeUndefined();
  });

  it('a weaker later action never overwrites a stronger event (like then open keeps like)', () => {
    let s = reducer(undefined, recordAction(pl(1, 'like', 10)));
    s = reducer(s, recordAction(pl(1, 'open', 20)));
    expect(s.events['1'].k).toBe('like');
    // weights still accumulate for the open (+0.5)
    expect(s.genreW.Action).toBeCloseTo(3.5);
    // undoing the weaker `open` must not erase the like event
    s = reducer(s, undoAction(pl(1, 'open')));
    expect(s.events['1'].k).toBe('like');
    // a stronger action does replace a weaker one
    let t = reducer(undefined, recordAction(pl(2, 'open', 10)));
    t = reducer(t, recordAction(pl(2, 'like', 20)));
    expect(t.events['2'].k).toBe('like');
  });

  it('nope is permanent (ring) and mildly negative; undo removes the exclusion', () => {
    let s = reducer(undefined, recordAction(pl(2, 'nope')));
    expect(s.nope).toContain(2);
    expect(s.genreW.Action).toBe(-1);
    s = reducer(s, undoAction(pl(2, 'nope')));
    expect(s.nope).not.toContain(2);
  });

  it('caps the nope ring and the events map (LRU by time)', () => {
    let s = initialTasteState;
    s = { ...s, nope: Array.from({ length: NOPE_CAP }, (_, i) => i + 10_000) };
    s = reducer(s, recordAction(pl(1, 'nope', 5)));
    expect(s.nope).toHaveLength(NOPE_CAP);
    expect(s.nope[s.nope.length - 1]).toBe(1);
    expect(s.nope).not.toContain(10_000);

    const events: Record<string, any> = {};
    for (let i = 0; i < EVENTS_CAP; i++) events[String(i + 100)] = { k: 'like', at: i + 1, g: [], t: [] };
    s = reducer({ ...initialTasteState, events }, recordAction(pl(1, 'like', 999_999)));
    expect(Object.keys(s.events)).toHaveLength(EVENTS_CAP);
    expect(s.events['100']).toBeUndefined(); // oldest evicted
    expect(s.events['1']).toBeDefined();
  });

  it('decays old weights lazily on the next action', () => {
    const day = 24 * 60 * 60 * 1000;
    let s = reducer(undefined, recordAction(pl(1, 'like', day)));
    s = reducer(s, recordAction({ ...pl(2, 'open', day + 90 * day), genres: ['Drama'], tags: [] }));
    expect(s.genreW.Action).toBeCloseTo(1.5, 1); // 3 halved by one half-life
    expect(s.genreW.Drama).toBeCloseTo(0.5);
  });

  it('impressions mark seen and apply tag-only skip penalties with a cooldown timestamp', () => {
    const s = reducer(
      undefined,
      recordImpressions({
        seen: [5, 5, 6],
        skipped: [{ malId: 7, genres: ['Action'], tags: [['Gore', 100]] }],
        now: 2000,
      })
    );
    expect(s.seen).toEqual([5, 6]);
    expect(s.skippedAt['7']).toBe(2000);
    expect(s.genreW.Action).toBeUndefined();
    expect(s.tagW.Gore).toBeCloseTo(-0.25);
  });

  it('acting on a skipped card clears its skip entry', () => {
    let s = reducer(undefined, recordImpressions({ seen: [], skipped: [{ malId: 7, genres: [], tags: [] }], now: 1 }));
    s = reducer(s, recordAction(pl(7, 'like')));
    expect(s.skippedAt['7']).toBeUndefined();
  });

  it('tracks cursors and seed usage; resetSkips and resetTaste clear', () => {
    let s = reducer(undefined, setCursor({ key: 'Action|SCORE_DESC', page: 3 }));
    s = reducer(s, markSeedsUsed({ ids: [1, 2], now: 50 }));
    expect(s.cursors['Action|SCORE_DESC']).toBe(3);
    expect(s.seedUsedAt).toEqual({ '1': 50, '2': 50 });
    s = reducer(s, recordImpressions({ seen: [1], skipped: [], now: 3 }));
    s = reducer(s, resetSkips());
    expect(s.seen).toEqual([]);
    s = reducer(s, setSeedGenres(['A']));
    s = reducer(s, resetTaste());
    expect(s).toEqual(initialTasteState);
  });
});
