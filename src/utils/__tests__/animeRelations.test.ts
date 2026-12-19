import { buildRelatedSections, formatLabel, relationLabel, walkFranchiseChain } from '../animeRelations';
import { cleanCharacterDescription, japaneseVoiceActor, mergeVoiceActors, normalizeCharacterEdges } from '../characters';

const node = (id: number, year: number | null, extra: object = {}) => ({
  id,
  idMal: id + 1000,
  title: { english: null, romaji: `T${id}` },
  type: 'ANIME',
  format: 'TV',
  startDate: { year },
  ...extra,
});

describe('buildRelatedSections', () => {
  it('orders prequels, current and sequels by start date and splits others', () => {
    const cur = node(3, 2023) as any;
    const s = buildRelatedSections(
      [
        { relationType: 'SEQUEL', node: node(4, 2025) },
        { relationType: 'PREQUEL', node: node(2, 2019) },
        { relationType: 'SIDE_STORY', node: node(9, 2021, { format: 'MOVIE' }) },
        { relationType: 'ADAPTATION', node: node(8, 2010, { type: 'MANGA' }) },
        { relationType: 'SPIN_OFF', node: node(10, null) },
        { relationType: 'SEQUEL', node: node(5, 2025, { idMal: null }) },
      ] as any,
      cur
    );
    expect(s.timeline.map((i) => i.anilistId)).toEqual([2, 3, 4, 5]);
    expect(s.timeline.find((i) => i.anilistId === 3)!.isCurrent).toBe(true);
    expect(s.timeline.find((i) => i.anilistId === 5)!.malId).toBeNull();
    expect(s.others.map((i) => i.anilistId)).toEqual([9, 10]);
  });
  it('has no timeline without prequel/sequel and dedupes', () => {
    const s = buildRelatedSections(
      [
        { relationType: 'SIDE_STORY', node: node(9, 2021) },
        { relationType: 'OTHER', node: node(9, 2021) },
        { relationType: 'SEQUEL', node: node(9, 2021) },
      ] as any,
      node(1, 2020) as any
    );
    expect(s.timeline.map((i) => i.anilistId)).toEqual([1, 9]);
    expect(s.others).toEqual([]);
    expect(buildRelatedSections(null).timeline).toEqual([]);
  });
  it('labels', () => {
    expect(relationLabel('SIDE_STORY')).toBe('Side story');
    expect(formatLabel('MOVIE')).toBe('Movie');
    expect(formatLabel('TV_SHORT')).toBe('TV Short');
  });
});

describe('characters helpers', () => {
  it('normalizes edges', () => {
    expect(normalizeCharacterEdges([{ node: { id: 1, name: { full: 'A' } }, role: 'MAIN' }, { node: null }, null])).toHaveLength(1);
    expect(normalizeCharacterEdges(undefined)).toEqual([]);
  });
  it('picks the Japanese VA', () => {
    const en = { id: 1, name: { full: 'E' }, languageV2: 'English' };
    const jp = { id: 2, name: { full: 'J' }, languageV2: 'Japanese' };
    expect(japaneseVoiceActor({ voiceActors: [en, jp] })).toBe(jp);
    expect(japaneseVoiceActor({ voiceActors: null })).toBeNull();
  });
  it('merges VAs uniquely, Japanese first', () => {
    const m = mergeVoiceActors([
      [{ id: 1, name: { full: 'Z' }, languageV2: 'English' }],
      [{ id: 1, name: { full: 'Z' }, languageV2: 'English' }, { id: 2, name: { full: 'Y' }, languageV2: 'Japanese' }],
    ]);
    expect(m.map((v) => v.id)).toEqual([2, 1]);
  });
  it('cleans descriptions', () => {
    expect(cleanCharacterDescription('__Age:__ 17<br>Hi ~!secret!~ there')).toBe('Age: 17\nHi  there');
    expect(cleanCharacterDescription(null)).toBe('');
  });
});

describe('walkFranchiseChain', () => {
  const e = (relationType: string, id: number, year = 2000 + id) => ({ relationType, node: node(id, year) }) as any;
  // 1 -> 2 -> 3 -> 4 -> 5 (sequel chain); current is 3.
  const graph: Record<number, any[]> = {
    1: [e('SEQUEL', 2)],
    2: [e('PREQUEL', 1), e('SEQUEL', 3)],
    3: [e('PREQUEL', 2), e('SEQUEL', 4)],
    4: [e('PREQUEL', 3), e('SEQUEL', 5), e('SIDE_STORY', 99)],
    5: [e('PREQUEL', 4)],
  };

  it('reaches S1 and S5 from S3 and feeds buildRelatedSections', async () => {
    const fetchEdges = jest.fn(async (id: number) => graph[id]);
    const edges = await walkFranchiseChain(3, graph[3], fetchEdges);
    expect(edges.map((x) => x.node!.id).sort()).toEqual([1, 2, 4, 5]);
    const s = buildRelatedSections(edges, node(3, 2003) as any);
    expect(s.timeline.map((i) => i.anilistId)).toEqual([1, 2, 3, 4, 5]);
  });

  it('is bounded by maxHops', async () => {
    const edges = await walkFranchiseChain(3, graph[3], async (id) => graph[id], 1);
    expect(edges.map((x) => x.node!.id).sort()).toEqual([2, 4]);
  });

  it('survives cycles and failed fetches', async () => {
    const cyc: Record<number, any[]> = { 1: [e('SEQUEL', 2)], 2: [e('SEQUEL', 1)] };
    expect((await walkFranchiseChain(1, cyc[1], async (id) => cyc[id])).map((x) => x.node!.id)).toEqual([2]);
    const out = await walkFranchiseChain(3, graph[3], async () => {
      throw new Error('boom');
    });
    expect(out.map((x) => x.node!.id).sort()).toEqual([2, 4]);
  });
});
