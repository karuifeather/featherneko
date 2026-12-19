/**
 * Unified debrid streaming adapter supporting AllDebrid, TorBox, and Premiumize
 * (Real-Debrid is handled via RealDebridAdapter).
 */

import {
  DebridClientError,
  getDebridProviderMeta,
  resolveDebridMagnet,
  type DebridProviderId,
} from '@/utils/debrid';
import {
  buildCandidateTorrents,
  type RealDebridAdapterPrefs,
} from '@/utils/adapters/realDebridAdapter';
import { nyaaPageHasNext, searchNyaa } from '@/utils/torrent/providers/nyaa';
import type {
  FetchStreamOptions,
  IStreamingApi,
  StreamResult,
  StreamingSearchResponse,
} from '@/utils/streamingApi';

const MAX_TORRENT_ATTEMPTS = 5;

export class DebridAdapter implements IStreamingApi {
  readonly hasProviderChoice = true;

  constructor(
    private readonly provider: Exclude<DebridProviderId, 'realdebrid'>,
    private readonly token: string,
    private readonly torrentPrefs: RealDebridAdapterPrefs = {}
  ) {}

  async search(
    query: string,
    page?: number
  ): Promise<StreamingSearchResponse> {
    const torrents = await searchNyaa(query, page);
    return {
      results: torrents.map((t) => ({
        id: t.hash,
        title: t.title,
        releaseDate: t.date || undefined,
        subOrDub: /\bdub\b/i.test(t.title) ? 'dub' : 'sub',
      })),
      currentPage: page ?? 1,
      hasNextPage: nyaaPageHasNext(torrents.length, page),
    };
  }

  async fetchStream(
    animeId: string,
    episodeNumber: number,
    options?: FetchStreamOptions
  ): Promise<StreamResult> {
    const apiToken = this.token.trim();
    const meta = getDebridProviderMeta(this.provider);
    if (!apiToken) {
      throw new DebridClientError(`${meta.name} API key not configured`, {
        provider: this.provider,
        isAuthError: true,
      });
    }

    const candidates = await buildCandidateTorrents(
      animeId,
      episodeNumber,
      { ...this.torrentPrefs, penalizeRdBlocked: false },
      options
    );
    if (!candidates.length) {
      throw new DebridClientError('No torrents available to try for this episode.', {
        provider: this.provider,
      });
    }

    let lastError: DebridClientError | null = null;
    for (const torrent of candidates.slice(0, MAX_TORRENT_ATTEMPTS)) {
      try {
        const resolved = await resolveDebridMagnet(this.provider, apiToken, torrent.magnet, {
          episodeNumber,
        });
        return {
          sources: [{ url: resolved.url, quality: 'default', isM3U8: false }],
          headers: null,
        };
      } catch (error) {
        if (!(error instanceof DebridClientError) || !error.retriable) {
          throw error;
        }
        lastError = error;
        if (__DEV__) {
          console.warn(`[Stream:${this.provider}] Torrent attempt failed, trying next:`, {
            hash: torrent.hash,
            message: error.message,
          });
        }
      }
    }

    throw (
      lastError ??
      new DebridClientError(`${meta.name} could not resolve any torrent for this episode.`, {
        provider: this.provider,
      })
    );
  }
}
