/**
 * Real-Debrid streaming adapter: multi-provider torrent search + RD magnet → direct HTTPS playback.
 */

import {
  addMagnet,
  getTorrentInfo,
  isRetriableTorrentError,
  pickBestVideoFile,
  pollUntilReady,
  RD_USER_MESSAGES,
  RealDebridError,
  selectFiles,
  unrestrictLink,
} from '@/utils/realDebridClient';
import { HEX_HASH_RE } from '@/utils/torrent/hash';
import { DEFAULT_ENABLED_PROVIDERS as TORRENT_DEFAULT_PROVIDERS } from '@/utils/torrent/providers';
import { nyaaPageHasNext, searchNyaa } from '@/utils/torrent/providers/nyaa';
import { searchTorrentsForEpisode } from '@/utils/torrent/search';
import type {
  TorrentProviderId,
  TorrentQualityFilter,
  TorrentResult,
  TorrentSearchPrefs,
} from '@/utils/torrent/types';
import type {
  FetchStreamOptions,
  IStreamingApi,
  StreamResult,
  StreamingSearchResponse,
} from '@/utils/streamingApi';

const MAX_TORRENT_ATTEMPTS = 5;

/** In-memory cache from recent search / fetch (hash → torrent row). */
const torrentByHash = new Map<string, TorrentResult>();

export interface RealDebridAdapterPrefs {
  minSeeders?: number;
  preferSub?: boolean;
  qualityFilter?: TorrentQualityFilter;
  excludeBatch?: boolean;
  maxResults?: number;
  enabledProviders?: TorrentProviderId[];
  autoPickTorrent?: boolean;
  penalizeRdBlocked?: boolean;
}

export async function buildCandidateTorrents(
  animeId: string,
  episodeNumber: number,
  torrentPrefs: RealDebridAdapterPrefs,
  options?: FetchStreamOptions
): Promise<TorrentResult[]> {
  const primaryHash = (options?.torrentHash ?? animeId).trim().toLowerCase();
  const prefs: TorrentSearchPrefs = {
    ...torrentPrefs,
    enabledProviders: torrentPrefs.enabledProviders?.length
      ? torrentPrefs.enabledProviders
      : TORRENT_DEFAULT_PROVIDERS,
  };
  const ranked =
    (await searchTorrentsForEpisode(
      {
        titleRomaji: options?.titleRomaji,
        titleEnglish: options?.titleEnglish,
        episodeNum: episodeNumber,
        dub: options?.dub,
      },
      prefs
    )) ?? [];

  for (const torrent of ranked) {
    torrentByHash.set(torrent.hash, torrent);
  }

  const candidates: TorrentResult[] = [];
  const pushUnique = (torrent: TorrentResult | undefined) => {
    if (!torrent || candidates.some((c) => c.hash === torrent.hash)) return;
    candidates.push(torrent);
  };

  if (options?.magnet?.trim()) {
    pushUnique(ranked.find((t) => t.hash === primaryHash));
    if (!candidates.length) {
      pushUnique({
        title: options.titleEnglish ?? options.titleRomaji ?? 'Torrent',
        magnet: options.magnet.trim(),
        hash: primaryHash,
        seeders: 0,
        leechers: 0,
        size: '',
        date: '',
        provider: 'nyaa',
      });
    }
  } else {
    pushUnique(ranked.find((t) => t.hash === primaryHash));
    if (!candidates.length && HEX_HASH_RE.test(primaryHash)) {
      const cached = torrentByHash.get(primaryHash);
      if (cached) pushUnique(cached);
    }
  }

  for (const torrent of ranked) {
    pushUnique(torrent);
  }

  return candidates;
}

export class RealDebridAdapter implements IStreamingApi {
  readonly hasProviderChoice = true;

  constructor(
    private readonly token: string,
    private readonly torrentPrefs: RealDebridAdapterPrefs = {}
  ) {}

  async search(
    query: string,
    page?: number
  ): Promise<StreamingSearchResponse> {
    const torrents = await searchNyaa(query, page);
    const results = torrents.map((t) => {
      torrentByHash.set(t.hash, t);
      return {
        id: t.hash,
        title: t.title,
        releaseDate: t.date || undefined,
        subOrDub: /\bdub\b/i.test(t.title) ? 'dub' : 'sub',
      };
    });

    return {
      results,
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
    if (!apiToken) {
      throw new RealDebridError('Real-Debrid API token not configured');
    }

    const candidates = await buildCandidateTorrents(
      animeId,
      episodeNumber,
      this.torrentPrefs,
      options
    );
    if (!candidates.length) {
      throw new RealDebridError('No torrents available to try for this episode.');
    }

    let lastError: RealDebridError | null = null;
    let infringingOnly = true;

    for (const torrent of candidates.slice(0, MAX_TORRENT_ATTEMPTS)) {
      try {
        return await this.fetchFromMagnet(apiToken, torrent.magnet, episodeNumber);
      } catch (error) {
        if (!(error instanceof RealDebridError) || !isRetriableTorrentError(error)) {
          throw error;
        }
        lastError = error;
        if (!/infringing/i.test(error.message)) {
          infringingOnly = false;
        }
        if (__DEV__) {
          console.warn('[Stream] Torrent attempt failed, trying next:', {
            hash: torrent.hash,
            title: torrent.title.slice(0, 80),
            message: error.message,
          });
        }
      }
    }

    if (lastError && infringingOnly) {
      throw new RealDebridError(
        RD_USER_MESSAGES.infringingFileExhausted,
        lastError.status,
        lastError.errorCode
      );
    }

    throw lastError ?? new RealDebridError(RD_USER_MESSAGES.torrentFailed);
  }

  private async fetchFromMagnet(
    apiToken: string,
    magnet: string,
    episodeNumber?: number
  ): Promise<StreamResult> {
    const { id: torrentId } = await addMagnet(apiToken, magnet);

    let info = await getTorrentInfo(apiToken, torrentId);
    if (info.status === 'waiting_files_selection') {
      const videoFile = pickBestVideoFile(info.files, episodeNumber);
      if (!videoFile) {
        throw new RealDebridError(RD_USER_MESSAGES.noVideoFile);
      }
      await selectFiles(apiToken, torrentId, String(videoFile.id));
    }

    info = await pollUntilReady(apiToken, torrentId);

    const link = info.links?.[0];
    if (!link) {
      throw new RealDebridError('Torrent ready but no download link available');
    }

    const unrestricted = await unrestrictLink(apiToken, link);
    const downloadUrl = unrestricted.download || unrestricted.link;
    if (!downloadUrl) {
      throw new RealDebridError('Real-Debrid returned an empty download URL');
    }

    return {
      sources: [{ url: downloadUrl, quality: 'default', isM3U8: false }],
      headers: null,
    };
  }
}
