/**
 * Pure mapping/sorting for AniList `Media.relations` (sequels, prequels, side stories...).
 * Only ANIME nodes are kept; only nodes with an idMal can be navigated to (details route is MAL id).
 */
import { titleFields } from '@/utils/displayTitle';

export interface RelationNode {
  id: number;
  idMal: number | null;
  title: { english?: string | null; romaji?: string | null } | null;
  format?: string | null;
  type?: string | null;
  status?: string | null;
  coverImage?: { large?: string | null } | null;
  startDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
}

export interface RelationEdge {
  relationType: string;
  node: RelationNode | null;
}

export interface RelatedItem {
  anilistId: number;
  malId: number | null;
  title: string;
  titleEnglish?: string;
  titleRomaji?: string;
  relationType: string;
  format: string | null;
  status: string | null;
  cover: string | null;
  year: number | null;
  /** Sortable yyyymmdd (0 when unknown). */
  sortKey: number;
  isCurrent: boolean;
}

export interface RelatedSections {
  /** Prequels + current + sequels, oldest first. Empty when there are no prequels/sequels. */
  timeline: RelatedItem[];
  /** Side stories, spin-offs, summaries, alternates etc., oldest first. */
  others: RelatedItem[];
}

const TIMELINE_TYPES = new Set(['PREQUEL', 'SEQUEL']);
const OTHER_TYPES = new Set(['SIDE_STORY', 'SPIN_OFF', 'PARENT', 'ALTERNATIVE', 'SUMMARY', 'CHARACTER', 'OTHER']);

const RELATION_LABELS: Record<string, string> = {
  PREQUEL: 'Prequel',
  SEQUEL: 'Sequel',
  SIDE_STORY: 'Side story',
  SPIN_OFF: 'Spin-off',
  PARENT: 'Parent story',
  ALTERNATIVE: 'Alternative',
  SUMMARY: 'Summary',
  CHARACTER: 'Shared characters',
  OTHER: 'Other',
};

export function relationLabel(type: string): string {
  return RELATION_LABELS[type] ?? type.replace(/_/g, ' ').toLowerCase();
}

export function formatLabel(format?: string | null): string | null {
  if (!format) return null;
  if (format === 'TV_SHORT') return 'TV Short';
  if (format === 'TV' || format === 'OVA' || format === 'ONA') return format;
  return format.charAt(0) + format.slice(1).toLowerCase().replace(/_/g, ' ');
}

function dateKey(d?: RelationNode['startDate']): number {
  if (!d?.year) return 0;
  return d.year * 10000 + (d.month ?? 1) * 100 + (d.day ?? 1);
}

function toItem(relationType: string, n: RelationNode, isCurrent: boolean): RelatedItem {
  return {
    anilistId: n.id,
    malId: n.idMal ?? null,
    ...titleFields(n.title, 'Unknown title'),
    relationType,
    format: n.format ?? null,
    status: n.status ?? null,
    cover: n.coverImage?.large ?? null,
    year: n.startDate?.year ?? null,
    sortKey: dateKey(n.startDate),
    isCurrent,
  };
}

/** Oldest first; unknown dates (not yet announced) last; stable on ties via title. */
function byDate(a: RelatedItem, b: RelatedItem): number {
  const ak = a.sortKey || Number.MAX_SAFE_INTEGER;
  const bk = b.sortKey || Number.MAX_SAFE_INTEGER;
  if (ak !== bk) return ak - bk;
  return a.title.localeCompare(b.title);
}

export function buildRelatedSections(
  edges: (RelationEdge | null | undefined)[] | null | undefined,
  current?: RelationNode | null
): RelatedSections {
  const timeline = new Map<number, RelatedItem>();
  const others = new Map<number, RelatedItem>();
  for (const e of edges ?? []) {
    const n = e?.node;
    if (!n || n.type !== 'ANIME' || n.id == null) continue;
    if (current && n.id === current.id) continue;
    if (TIMELINE_TYPES.has(e!.relationType)) {
      if (!timeline.has(n.id)) timeline.set(n.id, toItem(e!.relationType, n, false));
    } else if (OTHER_TYPES.has(e!.relationType)) {
      if (!others.has(n.id)) others.set(n.id, toItem(e!.relationType, n, false));
    }
  }
  // A node linked both as sequel and side story belongs on the timeline only.
  timeline.forEach((_v, id) => others.delete(id));
  const tl = [...timeline.values()];
  if (tl.length > 0 && current) tl.push(toItem('CURRENT', current, true));
  return { timeline: tl.sort(byDate), others: [...others.values()].sort(byDate) };
}

export const MAX_CHAIN_HOPS = 8;

/**
 * AniList only links *direct* prequels/sequels, so S1 is two hops from S3. Starting from the
 * current title's direct edges, follow PREQUEL edges backwards and SEQUEL edges forwards (each
 * through `fetchEdges`, which callers should cache per AniList id) up to `maxHops` hops, and
 * return every PREQUEL/SEQUEL anime reached as edges ready for `buildRelatedSections`.
 * Cycle-safe; a failed fetch just ends that branch.
 */
export async function walkFranchiseChain(
  currentId: number,
  directEdges: (RelationEdge | null | undefined)[] | null | undefined,
  fetchEdges: (anilistId: number) => Promise<(RelationEdge | null | undefined)[] | null | undefined>,
  maxHops: number = MAX_CHAIN_HOPS
): Promise<RelationEdge[]> {
  const found = new Map<number, RelationEdge>();
  const seen = new Set<number>([currentId]);

  const pick = (edges: typeof directEdges, type: 'PREQUEL' | 'SEQUEL'): RelationEdge[] =>
    (edges ?? []).filter(
      (e): e is RelationEdge =>
        !!e && e.relationType === type && !!e.node && e.node.type === 'ANIME' && e.node.id != null
    );

  for (const type of ['PREQUEL', 'SEQUEL'] as const) {
    let frontier = pick(directEdges, type);
    for (let hop = 0; hop < maxHops && frontier.length > 0; hop++) {
      const next: RelationEdge[] = [];
      for (const edge of frontier) {
        const id = edge.node!.id;
        if (seen.has(id)) continue;
        seen.add(id);
        found.set(id, edge);
        if (hop + 1 >= maxHops) continue;
        try {
          next.push(...pick(await fetchEdges(id), type));
        } catch {
          /* branch ends here */
        }
      }
      frontier = next;
    }
  }
  return [...found.values()];
}
