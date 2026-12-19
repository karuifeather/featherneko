/**
 * Stremio-style P2P torrent streaming adapter backed by the in-phone Android HTTP + libtorrent4j server.
 * Requires no Debrid API key.
 */

import { pickBestDebridVideoFile } from '@/utils/debrid/videoPick';
import {
  isLocalServerAvailable,
  prepareLocalTorrent,
  startLocalTorrentStream,
} from '@/utils/localServer';
import { buildCandidateTorrents, type RealDebridAdapterPrefs } from '@/utils/adapters/realDebridAdapter';
import type {
  FetchStreamOptions,
  IStreamingApi,
  StreamResult,
  StreamingSearchResponse,
} from '@/utils/streamingApi';
import { nyaaPageHasNext, searchNyaa } from '@/utils/torrent/providers/nyaa';
import { getTorrentProviderMeta } from '@/utils/torrent/providers';

const MAX_TORRENT_ATTEMPTS = 3;

export class LocalTorrentAdapter implements IStreamingApi {
  readonly hasProviderChoice = true;

  constructor(private readonly torrentPrefs: RealDebridAdapterPrefs = {}) {}

  async search(query: string, page?: number): Promise<StreamingSearchResponse> {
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
    if (!isLocalServerAvailable()) {
      throw new Error(
        'P2P torrent streaming requires the native Android app with the built-in server. Use Direct streaming or configure a Debrid key.'
      );
    }

    const candidates = await buildCandidateTorrents(
      animeId,
      episodeNumber,
      { ...this.torrentPrefs, penalizeRdBlocked: false },
      options
    );
    if (!candidates.length) {
      throw new Error('No torrents available for this episode.');
    }

    let lastError: Error | null = null;
    for (const torrent of candidates.slice(0, MAX_TORRENT_ATTEMPTS)) {
      try {
        const meta = await prepareLocalTorrent(torrent.magnet);
        const picked = pickBestDebridVideoFile(meta.files, episodeNumber);
        if (!picked) {
          throw new Error('This torrent has no playable video file.');
        }

        const stream = await startLocalTorrentStream(torrent.magnet, picked.index);
        const providerMeta = getTorrentProviderMeta(torrent.provider);
        return {
          sources: [
            {
              url: stream.streamUrl,
              quality: 'P2P',
              isM3U8: false,
            },
          ],
          headers: null,
          providerId: 'torrent',
          providerName: `P2P · ${providerMeta?.name ?? torrent.provider}`,
          torrentInfoHash: stream.infoHash,
        };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (__DEV__) {
          console.warn('[Stream:torrent] P2P torrent failed, trying next:', {
            hash: torrent.hash,
            message: lastError.message,
          });
        }
      }
    }

    throw lastError ?? new Error('Could not start P2P torrent stream.');
  }
}
