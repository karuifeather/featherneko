import { FeedEngine, type EngineInput } from '../feedEngine';
import { mulberry32 } from '../rng';
import { card } from '../testFixtures';
import * as sources from '../sources';

jest.mock('../sources');
const mocked = sources as jest.Mocked<typeof sources>;

const input = (over: Partial<EngineInput> = {}): EngineInput => ({
  mode: 'foryou',
  mature: false,
  profile: { 'g:Action': 1 },
  strength: 0.5,
  seeds: [{ malId: 1, title: 'Seed' }],
  seedGenres: ['Action'],
  nopeSets: [],
  filter: {
    mature: false,
    owned: new Set(),
    started: new Set(),
    nope: new Set(),
    seen: new Set(),
    skippedAt: {},
    now: 1,
  },
  ...over,
});

let nextId = 1000;
const page = (n: number, genres = ['Action']) => ({
  cards: Array.from({ length: n }, () => card(nextId++, { genres })),
  hasNextPage: true,
});

describe('FeedEngine', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    nextId = 1000;
  });

  it('loads all three sources and returns a mixed, deduped batch', async () => {
    mocked.fetchSeedRecs.mockResolvedValue(
      page(8).cards.map((c) => ({ card: c, source: 'rec' as const, seedMalId: 1, seedTitle: 'Seed', recRating: 10, seedCount: 1 }))
    );
    mocked.fetchPoolPage.mockImplementation(async () => page(10));
    const eng = new FeedEngine({ rng: mulberry32(1) });
    await eng.load(input(), false);
    const out = eng.take(12, input(), []);
    expect(out.length).toBe(12);
    expect(new Set(out.map((c) => c.card.malId)).size).toBe(12);
    expect(new Set(out.map((c) => c.source))).toEqual(new Set(['rec', 'taste', 'explore']));
  });

  it('hides mature (Ecchi) results unless enabled and asks AniList to exclude the genre', async () => {
    mocked.fetchSeedRecs.mockResolvedValue([]);
    mocked.fetchPoolPage.mockImplementation(async () => ({
      cards: [card(1, { genres: ['Comedy', 'Ecchi'] }), card(2, { genres: ['Comedy'] })],
      hasNextPage: false,
    }));
    const off = new FeedEngine({ rng: mulberry32(1) });
    await off.load(input(), false);
    const specs = mocked.fetchPoolPage.mock.calls.map((c) => c[0]);
    expect(specs.every((s) => s.genreNotIn?.includes('Ecchi'))).toBe(true);
    expect(off.take(10, input(), []).map((c) => c.card.malId)).not.toContain(1);

    mocked.fetchPoolPage.mockClear();
    const on = new FeedEngine({ rng: mulberry32(1) });
    const onInput = input({ mature: true, filter: { ...input().filter, mature: true } });
    await on.load(onInput, false);
    expect(mocked.fetchPoolPage.mock.calls.every((c) => !c[0].genreNotIn?.includes('Ecchi'))).toBe(true);
    expect(on.take(10, onInput, []).map((c) => c.card.malId)).toContain(1);
  });

  it('restore() returns the tail to the pools so it can be re-ranked', async () => {
    mocked.fetchSeedRecs.mockResolvedValue([]);
    mocked.fetchPoolPage.mockImplementation(async () => page(10));
    const eng = new FeedEngine({ rng: mulberry32(2) });
    await eng.load(input(), false);
    const first = eng.take(6, input(), []);
    const before = eng.poolSize();
    eng.restore(first.slice(3));
    expect(eng.poolSize()).toBe(before + 3);
    const again = eng.take(3, input(), []);
    expect(again).toHaveLength(3);
  });

  it('escalates relaxation and ends only after genuinely empty answers; failures do not escalate', async () => {
    mocked.fetchSeedRecs.mockResolvedValue([]);
    mocked.fetchPoolPage.mockResolvedValue({ cards: [], hasNextPage: false });
    const eng = new FeedEngine({ rng: mulberry32(3) });
    for (let i = 0; i < 3; i++) await eng.load(input({ seeds: [] }), false);
    expect(eng.level).toBe(3);
    expect(eng.exhausted).toBe(true);

    mocked.fetchPoolPage.mockRejectedValue(new Error('429'));
    const flaky = new FeedEngine({ rng: mulberry32(3) });
    await flaky.load(input({ seeds: [] }), false);
    expect(flaky.level).toBe(0);
    expect(flaky.exhausted).toBe(false);
  });

  it('uses trending for cold profiles and avoids the top genres when exploring', async () => {
    mocked.fetchSeedRecs.mockResolvedValue([]);
    mocked.fetchPoolPage.mockImplementation(async () => page(5));
    const eng = new FeedEngine({ rng: mulberry32(4) });
    await eng.load(input({ strength: 0, seeds: [] }), false);
    const specs = mocked.fetchPoolPage.mock.calls.map((c) => c[0]);
    expect(specs.some((s) => s.sort === 'TRENDING_DESC')).toBe(true);
    const warm = new FeedEngine({ rng: mulberry32(5) });
    mocked.fetchPoolPage.mockClear();
    await warm.load(input({ strength: 1, profile: { 'g:Action': 3, 'g:Drama': 2 } }), false);
    const explore = mocked.fetchPoolPage.mock.calls.map((c) => c[0]).find((s) => s.genreNotIn?.includes('Action') && !s.genreIn);
    expect(explore?.genreNotIn).toEqual(expect.arrayContaining(['Action', 'Drama', 'Ecchi']));
  });

  it('dropSeed removes cards pulled in by an undone like', async () => {
    mocked.fetchSeedRecs.mockResolvedValue([
      { card: card(500), source: 'rec', seedMalId: 7, seedTitle: 'S', recRating: 5, seedCount: 1 },
      { card: card(501), source: 'rec', seedMalId: 8, seedTitle: 'T', recRating: 5, seedCount: 1 },
    ]);
    mocked.fetchPoolPage.mockImplementation(async () => ({ cards: [], hasNextPage: false }));
    const eng = new FeedEngine({ rng: mulberry32(7) });
    await eng.load(input({ seeds: [{ malId: 7, title: '' }] }), false);
    expect(eng.pools.rec).toHaveLength(2);
    eng.dropSeed(7);
    expect(eng.pools.rec.map((c) => c.card.malId)).toEqual([501]);
  });

  it('prioritizeSeed makes a fresh like the first seed of the next rec batch', async () => {
    mocked.fetchSeedRecs.mockResolvedValue([]);
    mocked.fetchPoolPage.mockImplementation(async () => page(3));
    const eng = new FeedEngine({ rng: mulberry32(6), seedUsedAt: { '1': 5000, '2': 6000 } });
    const seeds = [{ malId: 1, title: '' }, { malId: 2, title: '' }, { malId: 99, title: '' }];
    eng.prioritizeSeed(99);
    await eng.load(input({ seeds }), false);
    expect(mocked.fetchSeedRecs.mock.calls[0][0][0]).toBe(99);
  });
});
