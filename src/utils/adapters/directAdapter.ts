/**
 * Direct streaming adapter wrapping the 10 native anime streaming providers + concurrent race engine.
 */

import { anilistGraphql } from '@/cache/anilistGraphql';
import { cachedQuery } from '@/cache/query';
import { resolveAnilistIdFromMal } from '@/metadata/anilistIdResolver';
import { buildDirectContext } from '@/utils/direct/match';
import { getDirectProviderMeta } from '@/utils/direct/providers';
import { raceDirectWatch } from '@/utils/direct/race';
import type { DirectMediaInfo, DirectProviderId } from '@/utils/direct/types';
import type {
  FetchStreamOptions,
  IStreamingApi,
  StreamResult,
  StreamingSearchResponse,
} from '@/utils/streamingApi';

export interface DirectAdapterPrefs {
  enabledProviders?: DirectProviderId[];
  preferredProvider?: DirectProviderId | 'auto';
  preferSub?: boolean;
}

const ANILIST_SEARCH_QUERY = `
  query ($search: String, $page: Int) {
    Page(page: $page, perPage: 10) {
      pageInfo { currentPage hasNextPage }
      media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
        id
        title { english romaji }
        coverImage { large }
        seasonYear
      }
    }
  }
`;

export class DirectStreamingAdapter implements IStreamingApi {
  readonly hasProviderChoice = true;

  constructor(private readonly prefs: DirectAdapterPrefs = {}) {}

  async search(query: string, page = 1): Promise<StreamingSearchResponse> {
    type SearchRes = {
      data?: {
        Page?: {
          pageInfo?: { currentPage?: number; hasNextPage?: boolean };
          media?: {
            id: number;
            title?: { english?: string; romaji?: string };
            coverImage?: { large?: string };
            seasonYear?: number;
          }[];
        };
      };
    };
    const data = await cachedQuery<SearchRes>(
      'ANILIST_SEARCH',
      `direct:${query.trim().toLowerCase()}:${page}`,
      () => anilistGraphql<SearchRes>(ANILIST_SEARCH_QUERY, { search: query, page }, 'ANILIST_SEARCH')
    );
    const pageData = data?.data?.Page;
    return {
      results: (pageData?.media ?? []).map((m) => ({
        id: String(m.id),
        title: m.title?.english || m.title?.romaji || String(m.id),
        image: m.coverImage?.large,
        releaseDate: m.seasonYear ? String(m.seasonYear) : undefined,
      })),
      currentPage: pageData?.pageInfo?.currentPage ?? page,
      hasNextPage: pageData?.pageInfo?.hasNextPage ?? false,
    };
  }

  async fetchStream(
    animeId: string,
    episodeNumber: number,
    options?: FetchStreamOptions
  ): Promise<StreamResult> {
    const parsedId = await resolveDirectAnilistId(animeId, options);
    if (parsedId == null) {
      throw new Error('AniList ID is required for direct streaming providers.');
    }

    const media: DirectMediaInfo = {
      id: parsedId,
      idMal: options?.malId ?? null,
      title: {
        english: options?.titleEnglish ?? null,
        romaji: options?.titleRomaji ?? null,
      },
      format: options?.format ?? null,
      status: options?.status ?? null,
      episodes: options?.episodes ?? null,
      seasonYear: options?.seasonYear ?? null,
    };

    const ctx = await buildDirectContext(media);
    const audio = options?.dub ? 'dub' : 'sub';
    const raced = await raceDirectWatch({
      context: ctx,
      episode: episodeNumber,
      audio,
      enabledProviders: this.prefs.enabledProviders,
      preferredProvider: options?.directProvider ?? this.prefs.preferredProvider ?? 'auto',
      excludeProviders: options?.excludeProviders,
      onProgress: options?.onProgress,
    });

    const primary = raced.streams[0];
    const headers = mergeStreamHeaders(primary?.referer, primary?.headers) ?? null;

    const providerLabel = getDirectProviderMeta(raced.provider)?.name ?? raced.provider;
    return {
      sources: raced.streams.map((s) => ({
        url: s.url,
        quality: s.quality ? `${s.server} · ${s.quality}` : s.server,
        isM3U8: s.type === 'hls' || s.url.includes('.m3u8'),
        streamType: s.type,
        referer: s.referer,
        headers: mergeStreamHeaders(s.referer, s.headers),
      })),
      headers,
      providerId: raced.provider,
      providerName: providerLabel,
      subtitles: raced.subtitles,
    };
  }
}

const positiveInt = (n: unknown): number | null =>
  typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null;

/**
 * The AniList id direct providers resolve by. With a MAL id but no AniList id (a record from the
 * Jikan / Kitsu fallback) it is mapped from the MAL id; `animeId` is then the MAL id and must
 * never be read as an AniList id. Without a MAL id, `animeId` is the AniList id.
 */
export async function resolveDirectAnilistId(
  animeId: string,
  options?: Pick<FetchStreamOptions, 'anilistId' | 'malId'>
): Promise<number | null> {
  const known = positiveInt(options?.anilistId);
  if (known) return known;
  const malId = positiveInt(options?.malId);
  if (malId) return resolveAnilistIdFromMal(malId).catch(() => null);
  return positiveInt(parseInt(animeId, 10));
}

function mergeStreamHeaders(
  referer?: string,
  extraHeaders?: Record<string, string>
): Record<string, string> | undefined {
  const merged: Record<string, string> = {};
  if (referer) {
    merged.Referer = referer;
    merged.Origin = referer.replace(/\/+$/, '');
  }
  if (extraHeaders) {
    Object.assign(merged, extraHeaders);
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}
