/**
 * Vault-only AniList query path. This is the ONLY module allowed to emit `isAdult: true`
 * (enforced by src/vault/__tests__/guard.test.ts). The main app's builders keep `isAdult: false`.
 */
import { MAX_TAGS, pickCover, stripDescription } from '@/discover/queries';
import type { VaultCard, VaultDetail, VaultPoolSpec, VaultTag } from './types';

export const VAULT_CARD_FIELDS = `
  id idMal isAdult
  title { english romaji }
  coverImage { extraLarge large medium color }
  bannerImage
  genres
  tags { name rank isMediaSpoiler isGeneralSpoiler }
  averageScore popularity format status episodes seasonYear
  description(asHtml: false)
`;

/** Builds a Page query for adult-flagged anime; only declares variables that are used. */
export function buildVaultPoolQuery(spec: VaultPoolSpec): {
  query: string;
  variables: Record<string, unknown>;
} {
  const perPage = Math.min(Math.max(spec.perPage ?? 25, 1), 50);
  const decl: string[] = ['$page: Int', '$perPage: Int', '$sort: [MediaSort]'];
  const args: string[] = ['type: ANIME', 'isAdult: true', 'sort: $sort'];
  const variables: Record<string, unknown> = { page: spec.page, perPage, sort: [spec.sort] };
  const search = spec.search?.trim();
  if (search) {
    decl.push('$search: String');
    args.push('search: $search');
    variables.search = search;
  }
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
  if (spec.tagIn?.length) {
    decl.push('$tagIn: [String]');
    args.push('tag_in: $tagIn');
    variables.tagIn = spec.tagIn;
  }
  if (spec.minScore != null) {
    decl.push('$minScore: Int');
    args.push('averageScore_greater: $minScore');
    variables.minScore = spec.minScore;
  }
  if (spec.year != null) {
    decl.push('$year: Int');
    args.push('seasonYear: $year');
    variables.year = spec.year;
  }
  if (spec.status) {
    decl.push('$status: MediaStatus');
    args.push('status: $status');
    variables.status = spec.status;
  }
  if (spec.statusNot) {
    decl.push('$statusNot: MediaStatus');
    args.push('status_not: $statusNot');
    variables.statusNot = spec.statusNot;
  }
  if (spec.idNotIn?.length) {
    decl.push('$idNotIn: [Int]');
    args.push('id_not_in: $idNotIn');
    variables.idNotIn = spec.idNotIn;
  }
  const query = `
    query (${decl.join(', ')}) {
      Page(page: $page, perPage: $perPage) {
        pageInfo { hasNextPage }
        media(${args.join(', ')}) { ${VAULT_CARD_FIELDS} }
      }
    }
  `;
  return { query, variables };
}

/** Single-title lookup by AniList id (details screen). Still constrained to adult-flagged media. */
export const VAULT_DETAILS_QUERY = `
  query ($id: Int) {
    Media(id: $id, type: ANIME, isAdult: true) { ${VAULT_CARD_FIELDS} }
  }
`;

/** Raw AniList media -> VaultCard. Returns null unless isAdult is true; does NOT need idMal. */
export function normalizeVaultMedia(m: any): VaultCard | null {
  if (!m || m.isAdult !== true || typeof m.id !== 'number') return null;
  const title: string = m.title?.english || m.title?.romaji;
  if (!title) return null;
  const tags: VaultTag[] = (Array.isArray(m.tags) ? m.tags : [])
    .filter((t: any) => t && !t.isMediaSpoiler && !t.isGeneralSpoiler && typeof t.name === 'string')
    .map((t: any) => ({ name: t.name as string, rank: Number(t.rank) || 0 }))
    .sort((a: VaultTag, b: VaultTag) => b.rank - a.rank)
    .slice(0, MAX_TAGS);
  return {
    anilistId: m.id,
    malId: m.idMal ?? null,
    title,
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
  };
}

/** Network helper: fetch one page. Phase 2 may wrap this in cachedQuery with a vault-only namespace. */
export async function fetchVaultPool(
  spec: VaultPoolSpec
): Promise<{ cards: VaultCard[]; hasNextPage: boolean }> {
  // Lazy import keeps the pure builders importable in tests without the network stack.
  const { anilistGraphql } = await import('@/cache/anilistGraphql');
  const { query, variables } = buildVaultPoolQuery(spec);
  const res = await anilistGraphql<any>(query, variables, 'VAULT_POOL_PAGE');
  const page = res?.data?.Page;
  const cards = ((page?.media ?? []) as any[])
    .map(normalizeVaultMedia)
    .filter((c): c is VaultCard => c != null);
  return { cards, hasNextPage: !!page?.pageInfo?.hasNextPage };
}

/** Details + recommendations in one request (vault-only). */
export const VAULT_DETAIL_FULL_QUERY = `
  query ($id: Int) {
    Media(id: $id, type: ANIME, isAdult: true) {
      ${VAULT_CARD_FIELDS}
      nextAiringEpisode { episode airingAt }
      startDate { year }
      studios(isMain: true) { nodes { name } }
      recommendations(perPage: 14, sort: RATING_DESC) {
        nodes { mediaRecommendation { ${VAULT_CARD_FIELDS} } }
      }
    }
  }
`;

export function normalizeVaultDetail(m: any): VaultDetail | null {
  const card = normalizeVaultMedia(m);
  if (!card) return null;
  const recs = ((m.recommendations?.nodes ?? []) as any[])
    .map((n) => normalizeVaultMedia(n?.mediaRecommendation))
    .filter((c): c is VaultCard => c != null && c.anilistId !== card.anilistId);
  return {
    card,
    nextEpisode: typeof m.nextAiringEpisode?.episode === 'number' ? m.nextAiringEpisode.episode : null,
    nextAiringAt: typeof m.nextAiringEpisode?.airingAt === 'number' ? m.nextAiringEpisode.airingAt : null,
    startYear: typeof m.startDate?.year === 'number' ? m.startDate.year : null,
    studios: ((m.studios?.nodes ?? []) as any[]).map((n) => n?.name).filter((n): n is string => !!n),
    recommendations: recs,
  };
}

/** Network helper for the details screen. Returns null when the id is not a vault title. */
export async function fetchVaultDetail(anilistId: number): Promise<VaultDetail | null> {
  const { anilistGraphql } = await import('@/cache/anilistGraphql');
  const res = await anilistGraphql<any>(VAULT_DETAIL_FULL_QUERY, { id: anilistId }, 'VAULT_DETAIL');
  return normalizeVaultDetail(res?.data?.Media);
}
