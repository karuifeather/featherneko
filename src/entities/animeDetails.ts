/**
 * Anime details loader: cached stable + volatile segments, one AniList request on a miss,
 * batched background revalidation of the volatile segment.
 *
 * DECISION (plan 3: merge queries). The details query now also requests the first 30
 * recommendation nodes (idMal, title, cover: about 150-200 B each, roughly 5-6 KB) and seeds
 * ANILIST_RECOMMENDATIONS with them, so opening the Recommendations tab costs no request.
 * That is well under the ~15 KB budget and it saves a round trip against AniList's low rate
 * limit. The nodes are stripped before the stable segment is written (it keeps only
 * `recommendations.pageInfo.total`) because stable is immutable for 90 d while
 * recommendations have their own 7 d / 30 d TTLs.
 * Characters are NOT merged: a useful slice is incomplete (the tab shows the full list), the
 * full list is ~25 edges with image URLs, and its TTLs are 14-90 d, so a separate cached
 * query is cheaper than carrying characters in every first-visit details request.
 */

import { getAnimeMedia } from '@/cache';
import * as cacheService from '@/cache/cacheService';
import { postJsonWithSourceHealth } from '@/cache/fetchWithSourceHealth';
import { cachedQuery } from '@/cache/query/cachedQuery';
import {
  STABLE_NS,
  stableKey,
  writeVolatileSegment,
  ensureVolatileFresh,
} from '@/cache/query/batchVolatile';
import { splitAnilistMedia, type AnilistMediaFull, type AnilistMediaStable } from '@/cache/utils/anilistMediaSplit';

export const ANIME_DETAILS_QUERY = `
  query ($mal_id: Int) {
    Page {
      media(idMal_in: [$mal_id], type: ANIME) {
        id
        idMal
        title { english romaji }
        genres
        bannerImage
        coverImage { large }
        status
        format
        episodes
        description
        rankings { rank context allTime year season }
        meanScore
        favourites
        popularity
        averageScore
        stats { statusDistribution { amount status } }
        startDate { day month year }
        endDate { day month year }
        nextAiringEpisode { episode airingAt timeUntilAiring }
        reviews { pageInfo { total } }
        recommendations(perPage: 30) {
          pageInfo { total }
          nodes { mediaRecommendation { idMal title { english romaji } coverImage { large } } }
        }
      }
    }
  }
`;

/** The segments carry the totals the tab strip needs; older entries may lack them. */
export function isCompleteMedia(m: AnilistMediaFull | null | undefined): m is AnilistMediaFull {
  return (
    m != null &&
    m.idMal != null &&
    m.reviews?.pageInfo?.total != null &&
    m.recommendations?.pageInfo?.total != null
  );
}

async function fetchDetailsStable(malId: number): Promise<AnilistMediaStable> {
  const res = await postJsonWithSourceHealth<{
    data?: { Page?: { media?: Array<Record<string, any>> } };
  }>(
    'https://graphql.anilist.co',
    { query: ANIME_DETAILS_QUERY, variables: { mal_id: malId } },
    { source: 'anilist', namespace: STABLE_NS }
  );
  const media = res?.data?.data?.Page?.media?.[0];
  if (!media) throw new Error('No anime data');

  const recNodes: unknown[] = media.recommendations?.nodes ?? [];
  const slim = {
    ...media,
    recommendations: media.recommendations ? { pageInfo: media.recommendations.pageInfo } : undefined,
  };
  const { stable, volatile } = splitAnilistMedia(slim as AnilistMediaFull);

  await writeVolatileSegment(malId, volatile, { status: stable.status, startDate: stable.startDate });

  const recs = recNodes.filter(
    (n) => (n as { mediaRecommendation?: { idMal?: number } })?.mediaRecommendation?.idMal != null
  );
  if (recs.length > 0) {
    await cacheService.set('ANILIST_RECOMMENDATIONS', String(malId), recs, { animeStatus: stable.status });
  }
  return stable;
}

/**
 * Cached details for a MAL id. A complete record (any age) is returned immediately and its volatile
 * segment is revalidated in the background through the batcher (subscribers of
 * ANIME_MEDIA_VOLATILE / ANIME_MEDIA_STABLE learn about changes). A miss costs one request.
 */
export async function loadAnimeDetails(
  malId: number,
  opts: {
    /**
     * Called with a partial record (saved by Home or Discover: title, cover, synopsis...) before
     * the one request for the details-only fields, so the screen renders at once.
     */
    onPartial?: (media: AnilistMediaFull) => void;
  } = {}
): Promise<AnilistMediaFull | null> {
  const cached = await getAnimeMedia(malId);
  if (isCompleteMedia(cached)) {
    void ensureVolatileFresh([malId]).catch(() => {});
    return cached;
  }
  if (cached && opts.onPartial && (cached as { title?: unknown }).title) opts.onPartial(cached);
  await cachedQuery<AnilistMediaStable>(
    STABLE_NS,
    stableKey(malId),
    () => fetchDetailsStable(malId),
    { isStableSegment: true },
    // A partial legacy entry must be replaced even though it looks fresh.
    { force: cached != null, overrides: { immutable: true } }
  );
  return getAnimeMedia(malId);
}
