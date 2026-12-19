/**
 * Network-backed candidate sources. Everything goes through cachedQuery + anilistGraphql so the
 * per-source budget / circuit breaker / stale-on-error rules apply. Payloads are cached already
 * normalized (spoiler tags removed, descriptions trimmed) to keep storage small.
 */
import { anilistGraphql } from '@/cache/anilistGraphql';
import { cachedQuery } from '@/cache/query';
import { cachedBatch } from '@/cache/query/cachedBatch';
import * as cacheService from '@/cache/cacheService';
import { setAnimeMediaMany } from '@/cache/animeMediaCache';
import { runWithPriority } from '@/cache/net/priorityContext';
import { stableStringify } from '@/cache/utils/discoveryKeys';
import { buildPoolQuery, CARDS_BY_ID_QUERY, normalizeMedia, SEED_RECS_QUERY, type PoolSpec } from './queries';
import type { Candidate, DiscoverCard } from './types';

export const NS_SEED_RECS = 'DISCOVER_SEED_RECS';
export const NS_POOL_PAGE = 'DISCOVER_POOL_PAGE';
export const NS_CARD = 'DISCOVER_CARD';

export const seedKey = (malId: number) => `seed:${malId}`;

function emptyCard(malId: number): DiscoverCard {
  return {
    malId, anilistId: 0, title: '', cover: '', coverColor: null, banner: null, genres: [], tags: [],
    score: null, popularity: 0, format: null, status: null, episodes: null, year: null,
    description: '', prequelMalIds: [],
  };
}
export const cardKey = (malId: number) => `card:${malId}`;

/** Card -> AniList-shaped media for the shared series record (fill-missing: never overrides details). */
function cardToMedia(c: DiscoverCard): Record<string, unknown> {
  return {
    id: c.anilistId || undefined,
    idMal: c.malId,
    title: { english: c.titleEnglish ?? null, romaji: c.titleRomaji ?? c.title },
    coverImage: c.cover ? { large: c.cover } : undefined,
    bannerImage: c.banner,
    genres: c.genres,
    description: c.description || undefined,
    format: c.format ?? undefined,
    status: c.status ?? undefined,
    episodes: c.episodes ?? undefined,
    averageScore: c.score ?? undefined,
    popularity: c.popularity || undefined,
  };
}

/**
 * Keep every card Discover downloaded: per-series card cache (library taste lookups skip it) and
 * the shared series record (details renders title/cover/synopsis at once; never overrides data
 * the details screen fetched). Called only on network responses. Never throws.
 */
async function rememberCards(cards: readonly DiscoverCard[], cardsStored = false): Promise<void> {
  if (cards.length === 0) return;
  try {
    const seen = new Set<number>();
    const unique = cards.filter((c) => !seen.has(c.malId) && seen.add(c.malId));
    if (!cardsStored) {
      await cacheService.setMany(
        unique.map((c) => ({ namespace: NS_CARD, key: cardKey(c.malId), data: c, options: { silent: true } }))
      );
    }
    await setAnimeMediaMany(
      unique.map((c) => ({ malId: c.malId, media: cardToMedia(c) as never })),
      undefined,
      'fill-missing'
    );
  } catch {
    // best effort
  }
}

interface SeedRecPayload {
  seedMalId: number;
  seedTitle: string;
  seedTitleEnglish?: string;
  seedTitleRomaji?: string;
  recs: Array<{ rating: number; card: DiscoverCard }>;
}

export interface PoolPage {
  cards: DiscoverCard[];
  hasNextPage: boolean;
}

function wrap<R>(background: boolean, fn: () => R): R {
  return background ? runWithPriority('background', fn) : fn();
}

/**
 * "Because you liked X": recommendations cached per seed. Seeds rotate between batches, so a batch
 * usually shares most seeds with earlier ones: only seeds not cached (or past soft TTL, refreshed
 * in the background) are requested, all in one query.
 */
export async function fetchSeedRecs(seedIds: number[], background: boolean): Promise<Candidate[]> {
  if (seedIds.length === 0) return [];
  const bySeed = await cachedBatch<SeedRecPayload>(
    NS_SEED_RECS,
    seedIds,
    seedKey,
    async (ids) => {
      const sorted = [...ids].sort((a, b) => a - b);
      const res = await anilistGraphql<any>(SEED_RECS_QUERY, { ids: sorted }, NS_SEED_RECS);
      const media: any[] = res?.data?.Page?.media ?? [];
      const out = new Map<number, SeedRecPayload>();
      for (const m of media) {
        if (m?.idMal == null) continue;
        out.set(m.idMal as number, {
          seedMalId: m.idMal as number,
          seedTitle: (m.title?.english || m.title?.romaji || '') as string,
          ...(m.title?.english ? { seedTitleEnglish: m.title.english as string } : {}),
          ...(m.title?.romaji ? { seedTitleRomaji: m.title.romaji as string } : {}),
          recs: ((m.recommendations?.nodes ?? []) as any[])
            .map((n) => ({ rating: Number(n?.rating) || 0, card: normalizeMedia(n?.mediaRecommendation) }))
            .filter((r): r is { rating: number; card: DiscoverCard } => r.card != null && r.rating > 0),
        });
      }
      void rememberCards([...out.values()].flatMap((p) => p.recs.map((r) => r.card)));
      return out;
    },
    {
      background,
      // A seed AniList returns nothing for: remember the empty answer instead of asking again.
      missingValue: (id) => ({ seedMalId: id, seedTitle: '', recs: [] }),
    }
  );
  return mergeSeedRecs(seedIds.map((id) => bySeed.get(id)).filter((p): p is SeedRecPayload => p != null));
}

/** Merge recommendation edges from several seeds into one candidate per show. */
export function mergeSeedRecs(payload: readonly SeedRecPayload[]): Candidate[] {
  const byId = new Map<number, Candidate & { _best: number }>();
  for (const seed of payload) {
    for (const r of seed.recs) {
      const cur = byId.get(r.card.malId);
      if (!cur) {
        byId.set(r.card.malId, {
          card: r.card,
          source: 'rec',
          seedMalId: seed.seedMalId,
          seedTitle: seed.seedTitle,
          seedTitleEnglish: seed.seedTitleEnglish,
          seedTitleRomaji: seed.seedTitleRomaji,
          recRating: r.rating,
          seedCount: 1,
          _best: r.rating,
        });
      } else {
        cur.recRating = (cur.recRating ?? 0) + r.rating;
        cur.seedCount = (cur.seedCount ?? 1) + 1;
        if (r.rating > cur._best) {
          cur._best = r.rating;
          cur.seedMalId = seed.seedMalId;
          cur.seedTitle = seed.seedTitle;
          cur.seedTitleEnglish = seed.seedTitleEnglish;
          cur.seedTitleRomaji = seed.seedTitleRomaji;
        }
      }
    }
  }
  return [...byId.values()].map((c) => {
    const out: Candidate & { _best?: number } = c;
    delete out._best;
    return out;
  });
}

export async function fetchPoolPage(spec: PoolSpec, background: boolean): Promise<PoolPage | null> {
  return wrap(background, () =>
    cachedQuery<PoolPage>(NS_POOL_PAGE, stableStringify(spec), async () => {
      const { query, variables } = buildPoolQuery(spec);
      const res = await anilistGraphql<any>(query, variables, NS_POOL_PAGE);
      const page = res?.data?.Page;
      const cards = ((page?.media ?? []) as any[])
        .map(normalizeMedia)
        .filter((c): c is DiscoverCard => c != null);
      void rememberCards(cards);
      return { cards, hasNextPage: !!page?.pageInfo?.hasNextPage };
    })
  );
}

/**
 * Genres/tags of the user's library, cached per series: only ids never seen anywhere in Discover
 * (or past their 30 d soft TTL) are requested, in one query of up to 50.
 */
export async function fetchCardsByIds(malIds: number[], background = true): Promise<DiscoverCard[]> {
  if (malIds.length === 0) return [];
  const ids = [...new Set(malIds)].slice(0, 50);
  const byId = await cachedBatch<DiscoverCard>(
    NS_CARD,
    ids,
    cardKey,
    async (missing) => {
      const r = await anilistGraphql<any>(CARDS_BY_ID_QUERY, { ids: [...missing].sort((a, b) => a - b) }, NS_CARD);
      const cards = ((r?.data?.Page?.media ?? []) as any[])
        .map(normalizeMedia)
        .filter((c): c is DiscoverCard => c != null);
      void rememberCards(cards, true);
      return new Map(cards.map((c) => [c.malId, c]));
    },
    // Ids AniList won't return (adult, unmapped) get an empty placeholder: not asked for again.
    { background, missingValue: (id) => emptyCard(id) }
  );
  return ids.map((id) => byId.get(id)).filter((c): c is DiscoverCard => c != null && c.title !== '');
}
