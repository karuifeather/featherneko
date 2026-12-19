import { buildRelatedSections, formatLabel, relationLabel, walkFranchiseChain } from '../animeRelations';
import { characterDescriptionToBBCode, japaneseVoiceActor, mergeVoiceActors, normalizeCharacterEdges } from '../characters';
import { parseBBCode } from '@/content/rich-text/parse-bbcode';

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
});

describe('characterDescriptionToBBCode', () => {
  const textOf = (n: any): string => (n.type === 'text' ? n.text : (n.children ?? []).map(textOf).join(''));
  const find = (n: any, type: string): any[] =>
    [...(n.type === type ? [n] : []), ...(n.children ?? []).flatMap((c: any) => find(c, type))];
  const parse = (raw: string) => parseBBCode(characterDescriptionToBBCode(raw));

  it('converts AniList markdown to BBCode', () => {
    expect(characterDescriptionToBBCode('__Age:__ 17<br>Hi ~!secret!~ there')).toBe(
      '[b]Age:[/b] 17\nHi [spoiler]secret[/spoiler] there'
    );
    expect(characterDescriptionToBBCode('Mentor of [Fern](https://anilist.co/character/183965/Fern).')).toBe(
      'Mentor of [url=https://anilist.co/character/183965/Fern]Fern[/url].'
    );
    expect(characterDescriptionToBBCode('*Calm* and _kind_, **brave**, ~~old~~ ~~~centered~~~')).toBe(
      '[i]Calm[/i] and [i]kind[/i], [b]brave[/b], [s]old[/s] centered'
    );
    expect(characterDescriptionToBBCode(null)).toBe('');
    expect(characterDescriptionToBBCode('~! !~')).toBe('');
  });

  it('keeps underscores inside URLs and words', () => {
    expect(characterDescriptionToBBCode('[Stark](https://anilist.co/character/1/Stark_the_Warrior) snake_case')).toBe(
      '[url=https://anilist.co/character/1/Stark_the_Warrior]Stark[/url] snake_case'
    );
  });

  it('renders links and spoilers via the rich-text pipeline, never raw markdown', () => {
    const ast = parse(
      '__Height:__ 160 cm<br><br>An elf mage and former member of the hero party. She takes on ' +
        '[Fern](https://anilist.co/character/183965/Fern) as her apprentice in ' +
        '[Sousou no Frieren](https://anilist.co/anime/154587/Sousou-no-Frieren/).\n\n' +
        '~!She later defeats [Aura](https://anilist.co/character/190000/Aura).!~'
    );
    const text = textOf(ast);
    expect(text).not.toMatch(/\]\(|~!|!~|__|<br/);
    expect(text).toContain('Height:');
    const links = find(ast, 'link');
    expect(links.map((l) => l.href)).toEqual([
      'https://anilist.co/character/183965/Fern',
      'https://anilist.co/anime/154587/Sousou-no-Frieren/',
      'https://anilist.co/character/190000/Aura',
    ]);
    expect(links.map(textOf)).toEqual(['Fern', 'Sousou no Frieren', 'Aura']);
    const [spoiler, ...rest] = find(ast, 'spoiler');
    expect(rest).toHaveLength(0);
    expect(textOf(spoiler)).toContain('She later defeats Aura');
    expect(find(ast, 'strong').map(textOf)).toEqual(['Height:']);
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
