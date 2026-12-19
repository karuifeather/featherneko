import type { DiscoverCard, DiscoverTag } from './types';

/** Cached cards keep only the strongest tags (a 6-seed response is ~290 KB raw). */
export const MAX_TAGS = 12;

/** Fields every Discover query requests; keep in sync with normalizeMedia. */
export const CARD_FIELDS = `
  id idMal isAdult
  title { english romaji }
  coverImage { extraLarge large medium color }
  bannerImage
  genres
  tags { name rank isMediaSpoiler isGeneralSpoiler }
  averageScore popularity format status episodes seasonYear
  description(asHtml: false)
  relations { edges { relationType(version: 2) node { idMal type } } }
`;

export const SEED_RECS_QUERY = `
  query ($ids: [Int]) {
    Page(perPage: 6) {
      media(idMal_in: $ids, type: ANIME) {
        idMal
        title { english romaji }
        recommendations(perPage: 12, sort: [RATING_DESC]) {
          nodes { rating mediaRecommendation { ${CARD_FIELDS} } }
        }
      }
    }
  }
`;

export const CARDS_BY_ID_QUERY = `
  query ($ids: [Int]) {
    Page(perPage: 50) {
      media(idMal_in: $ids, type: ANIME) { ${CARD_FIELDS} }
    }
  }
`;

export interface PoolSpec {
  page: number;
  sort: 'SCORE_DESC' | 'POPULARITY_DESC' | 'TRENDING_DESC';
  genreIn?: string[];
  genreNotIn?: string[];
  minScore?: number;
  minPopularity?: number;
  maxPopularity?: number;
}

/** Builds a Page query that only declares the variables actually used (AniList dislikes nulls). */
export function buildPoolQuery(spec: PoolSpec): { query: string; variables: Record<string, unknown> } {
  const decl: string[] = ['$page: Int', '$sort: [MediaSort]'];
  const args: string[] = [
    'type: ANIME',
    'isAdult: false',
    'sort: $sort',
    'format_in: [TV, MOVIE, ONA]',
  ];
  const variables: Record<string, unknown> = { page: spec.page, sort: [spec.sort] };
  if (spec.genreIn?.length) {
    decl.push('$genreIn: [String]');
    args.push('genre_in: $genreIn');
    variables.genreIn = spec.genreIn;
  }
  if (spec.genreNotIn?.length) {
    decl.push('$genreNotIn: [String]');
    args.push('genre_not_in: $genreNotIn');
    variables.genreNotIn = spec.genreNotIn;
  }
  if (spec.minScore != null) {
    decl.push('$minScore: Int');
    args.push('averageScore_greater: $minScore');
    variables.minScore = spec.minScore;
  }
  if (spec.minPopularity != null) {
    decl.push('$minPop: Int');
    args.push('popularity_greater: $minPop');
    variables.minPop = spec.minPopularity;
  }
  if (spec.maxPopularity != null) {
    decl.push('$maxPop: Int');
    args.push('popularity_lesser: $maxPop');
    variables.maxPop = spec.maxPopularity;
  }
  const query = `
    query (${decl.join(', ')}) {
      Page(page: $page, perPage: 25) {
        pageInfo { hasNextPage }
        media(${args.join(', ')}) { ${CARD_FIELDS} }
      }
    }
  `;
  return { query, variables };
}

/**
 * Relations that mean "you should know the other show first". A movie / special / side story of
 * an unstarted franchise (e.g. a Detective Conan film) is dropped just like a sequel.
 */
const ENTRY_RELATIONS: ReadonlySet<string> = new Set(['PREQUEL', 'PARENT', 'SIDE_STORY', 'SUMMARY']);

const DESC_MAX = 400;

export function stripDescription(raw: string | null | undefined): string {
  if (!raw) return '';
  const s = raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > DESC_MAX ? `${s.slice(0, DESC_MAX - 1).trimEnd()}…` : s;
}

/** Best available AniList cover: extraLarge > large > medium. Old cached payloads lack some keys. */
export function pickCover(ci: any): string {
  return ci?.extraLarge || ci?.large || ci?.medium || '';
}

/** Raw AniList media -> DiscoverCard. Returns null when it can't be keyed by MAL id or is adult. */
export function normalizeMedia(m: any): DiscoverCard | null {
  if (!m || m.idMal == null || m.isAdult) return null;
  const title: string = m.title?.english || m.title?.romaji;
  if (!title) return null;
  const tags = (Array.isArray(m.tags) ? m.tags : [])
    .filter((t: any) => t && !t.isMediaSpoiler && !t.isGeneralSpoiler && typeof t.name === 'string')
    .map((t: any) => ({ name: t.name as string, rank: Number(t.rank) || 0 }))
    .sort((a: DiscoverTag, b: DiscoverTag) => b.rank - a.rank)
    .slice(0, MAX_TAGS);
  const prequelMalIds: number[] = (m.relations?.edges ?? [])
    .filter((e: any) => ENTRY_RELATIONS.has(e?.relationType) && e?.node?.type === 'ANIME' && e?.node?.idMal != null)
    .map((e: any) => e.node.idMal as number);
  return {
    malId: m.idMal,
    anilistId: m.id ?? 0,
    title,
    ...(m.title?.english ? { titleEnglish: m.title.english as string } : {}),
    ...(m.title?.romaji ? { titleRomaji: m.title.romaji as string } : {}),
    cover: pickCover(m.coverImage),
    coverColor: m.coverImage?.color ?? null,
    banner: m.bannerImage ?? null,
    genres: Array.isArray(m.genres) ? m.genres : [],
    tags,
    score: typeof m.averageScore === 'number' ? m.averageScore : null,
    popularity: Number(m.popularity) || 0,
    format: m.format ?? null,
    status: m.status ?? null,
    episodes: m.episodes ?? null,
    year: m.seasonYear ?? null,
    description: stripDescription(m.description),
    prequelMalIds,
  };
}
