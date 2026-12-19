/**
 * Anime title matching, Sørensen–Dice similarity, prequel episode offset,
 * and AniList / AniZip context helpers (ported from aryaniiil/anime-api).
 */

import axios from 'axios';
import { anilistGraphql } from '@/cache/anilistGraphql';
import { decodeHtmlEntities } from '@/utils/torrent/hash';
import { directFetchJson } from '@/utils/direct/http';
import { getShowMatch, setShowMatch } from '@/utils/direct/showMatchCache';
import type {
  AniZipMappingData,
  DirectContext,
  DirectMediaInfo,
} from '@/utils/direct/types';

export const SHOW_IDENTITY_TTL_MS = 6 * 60 * 60 * 1000;
export const MAPPING_TTL_MS = 24 * 60 * 60 * 1000;

const ttlStore = new Map<string, { expiresAt: number; data: unknown }>();

export function getDirectCache<T>(key: string): T | null {
  const entry = ttlStore.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    ttlStore.delete(key);
    return null;
  }
  return entry.data as T;
}

export function setDirectCache(key: string, data: unknown, ttlMs: number): void {
  ttlStore.set(key, { data, expiresAt: Date.now() + ttlMs });
}

export function clearDirectCache(): void {
  ttlStore.clear();
}

export function decodeEntities(s = ''): string {
  return decodeHtmlEntities(s).trim();
}

export function stripTags(html = ''): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '));
}

export function attr(tag: string, name: string): string {
  const re = new RegExp(`${name}=["']([^"']*)["']`, 'i');
  const m = tag.match(re);
  return m ? decodeEntities(m[1]) : '';
}

export function norm(s = ''): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Sørensen–Dice bigram coefficient between two normalized titles. */
export function diceCoeff(a: string, b: string): number {
  const na = norm(a);
  const nb = norm(b);
  if (na === nb) return 1.0;
  if (na.length < 2 || nb.length < 2) return 0.0;

  const bigrams = new Map<string, number>();
  for (let i = 0; i < na.length - 1; i++) {
    const bg = na.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) ?? 0) + 1);
  }

  let hits = 0;
  for (let i = 0; i < nb.length - 1; i++) {
    const bg = nb.slice(i, i + 2);
    const count = bigrams.get(bg) ?? 0;
    if (count > 0) {
      hits += 1;
      bigrams.set(bg, count - 1);
    }
  }
  return (2 * hits) / (na.length + nb.length - 2);
}

export function titleScore(query: string, candidate: string, slug: string): number {
  const base = Math.max(diceCoeff(query, candidate), diceCoeff(query, slug.replace(/-/g, ' ')));
  const qnum = norm(query).match(/\d+/)?.[0] ?? '';
  const snum = slug.match(/\d+/)?.[0] ?? '';

  if (qnum && snum && qnum !== snum) return base * 0.65;
  if (qnum && !snum) return base * 0.65;
  if (!qnum && snum) {
    const n = parseInt(snum, 10);
    if (n > 1 && n < 1900) return base * (1 - 0.06 * (n - 1));
  }

  const isMovieQ = /\b(movie|film|the movie)\b/i.test(query);
  const isMovieM = /\b(movie|film)\b/i.test(candidate) || /movie|film/i.test(slug);
  if (isMovieQ && !isMovieM) return base * 0.4;

  const qlen = norm(query).length;
  const slen = norm(slug.replace(/-/g, ' ')).length;
  return slen > qlen * 1.6 + 4 ? base * 0.8 : base;
}

export function buildSearchQueries(title: string): string[] {
  const clean = (title || '').trim();
  const queries: string[] = [clean];
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length > 4) queries.push(words.slice(0, 4).join(' '));
  if (words.length > 3) queries.push(words.slice(0, 3).join(' '));
  const stripped = clean
    .replace(/\bseason\s*\d+\b|\bpart\s*\d+\b|\b\d+(?:rd|th|st|nd)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped && stripped !== clean) queries.push(stripped);

  return [...new Set(queries)].filter((q) => q.length >= 3);
}

export async function findTopSlugs(
  titles: string[],
  searchFn: (q: string) => Promise<{ slug: string; text?: string }[]>,
  limit = 6
): Promise<{ slug: string; title: string; score: number }[]> {
  const queries = new Set<string>();
  for (const title of titles.slice(0, 4)) {
    for (const q of buildSearchQueries(title)) queries.add(q);
  }

  const resultsList = await Promise.all(
    [...queries].map((q) => searchFn(q).catch(() => []))
  );

  const candidates = new Map<string, string>();
  for (const list of resultsList) {
    for (const r of list) {
      if (r.slug && !candidates.has(r.slug)) {
        candidates.set(r.slug, r.text ?? '');
      }
    }
  }

  const scored: { slug: string; title: string; score: number }[] = [];
  for (const [slug, text] of candidates.entries()) {
    let best = 0;
    for (const title of titles.slice(0, 2)) {
      best = Math.max(best, titleScore(title, text, slug));
    }
    if (best >= 0.5) scored.push({ slug, title: text, score: best });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

interface RelationEdge {
  relationType?: string;
  node?: {
    type?: string;
    episodes?: number;
    relations?: { edges?: RelationEdge[] };
  };
}

function calcPrequelOffset(relations: { edges?: RelationEdge[] } | undefined, depth = 0): number {
  if (!relations || depth > 5) return 0;
  for (const edge of relations.edges ?? []) {
    const node = edge.node;
    if (edge.relationType === 'PREQUEL' && node?.type === 'ANIME' && (node.episodes ?? 0) >= 5) {
      return (node.episodes ?? 0) + calcPrequelOffset(node.relations, depth + 1);
    }
  }
  return 0;
}

const RELATION_FRAGMENT =
  'edges{relationType(version:2) node{id type episodes relations{' +
  'edges{relationType(version:2) node{id type episodes relations{' +
  'edges{relationType(version:2) node{id type episodes relations{' +
  'edges{relationType(version:2) node{id type episodes}}}}}}}}}}}';

export async function getPrequelOffset(anilistId: number): Promise<number> {
  const key = `np-offset:${anilistId}`;
  const hit =
    getDirectCache<number>(key) ??
    (await getShowMatch<number>(key, { markServed: false }).catch(() => null));
  if (hit !== null) return hit;

  let offset = 0;
  let failed = false;
  try {
    const gql = `query($id:Int){Media(id:$id,type:ANIME){relations{${RELATION_FRAGMENT}}}}`;
    const data = await anilistGraphql<{
      data?: { Media?: { relations?: { edges?: RelationEdge[] } } };
    }>(gql, { id: anilistId }, 'PROVIDER_SHOW_MAP');
    offset = calcPrequelOffset(data?.data?.Media?.relations);
  } catch {
    offset = 0;
    failed = true;
  }

  // Persist only real answers; a failed lookup must not pin 0 for 30 days.
  if (failed) setDirectCache(key, offset, SHOW_IDENTITY_TTL_MS);
  else await setShowMatch(key, offset);
  return offset;
}

export function buildAnimeTitles(media?: DirectMediaInfo | null, anizip?: AniZipMappingData | null): string[] {
  const titles = anizip?.titles ?? {};
  const raw = [
    media?.title?.english,
    media?.title?.romaji,
    media?.title?.native,
    ...(media?.synonyms ?? []),
    titles.en,
    titles['x-jat'],
    titles.ja,
  ];
  return [...new Set(raw.filter((t): t is string => typeof t === 'string' && t.trim().length > 0))];
}

export function expectedEpisodeCount(media?: DirectMediaInfo | null, anizip?: AniZipMappingData | null): number | null {
  const counts: number[] = [];
  if (typeof media?.episodes === 'number' && media.episodes > 0) {
    counts.push(media.episodes);
  }
  for (const k of Object.keys(anizip?.episodes ?? {})) {
    const n = parseInt(k, 10);
    if (Number.isFinite(n) && n > 0) counts.push(n);
  }
  return counts.length ? Math.max(...counts) : null;
}

export async function selectSeries<T extends { number: number }>(
  candidates: { slug: string; title: string; score: number }[],
  scrapeFn: (slug: string) => Promise<T[]>,
  expected: number | null,
  status: string | null | undefined,
  offset: number,
  minScore = 0.65
): Promise<{ slug: string; title: string; episodes: T[]; mode: 'local' | 'offset'; score: number } | null> {
  const scored = await Promise.all(
    candidates.map(async (cand) => {
      try {
        const episodes = await scrapeFn(cand.slug);
        const nums = episodes.map((e) => e.number);
        const localHits = expected
          ? nums.filter((x) => x >= 1 && x <= expected).length
          : nums.length;
        const offsetHits =
          expected && offset
            ? nums.filter((x) => x > offset && x <= offset + expected).length
            : 0;
        const mode: 'local' | 'offset' = offsetHits > localHits ? 'offset' : 'local';
        const hits = Math.max(localHits, offsetHits);
        let countScore = 1.0;
        if (expected && expected >= 6) {
          const needed = status === 'FINISHED' ? Math.ceil((expected * 9) / 10) : Math.max(1, expected - 3);
          countScore = hits >= needed ? 1.0 : needed > 0 ? hits / needed : 0;
        }
        return {
          ...cand,
          episodes,
          mode,
          score: cand.score * 0.7 + countScore * 0.3,
        };
      } catch {
        return null;
      }
    })
  );

  const viable = scored
    .filter((r): r is NonNullable<typeof r> => r !== null && r.episodes.length > 0 && r.score >= minScore)
    .sort((a, b) => b.score - a.score);

  return viable[0] ?? null;
}

export async function fetchAniZipMappings(anilistId: number): Promise<AniZipMappingData | null> {
  const key = `np-anizip:${anilistId}`;
  const hit = await getShowMatch<AniZipMappingData>(key, { markServed: false }).catch(() => null);
  if (hit) return hit;

  try {
    const data = await directFetchJson<AniZipMappingData>(
      `https://api.ani.zip/mappings?anilist_id=${anilistId}`,
      undefined,
      10000
    );
    if (data && typeof data === 'object') {
      await setShowMatch(key, data);
      return data;
    }
  } catch {
    // Optional enrichment
  }
  return null;
}

export async function buildDirectContext(media: DirectMediaInfo): Promise<DirectContext> {
  const anizip = await fetchAniZipMappings(media.id).catch(() => null);
  return { media, anizip };
}
