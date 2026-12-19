/**
 * Streaming adapter registry — Debrid (Real-Debrid, AllDebrid, TorBox, Premiumize),
 * Native Direct providers (10 raced extractors), and Kuhi / aryaniiil/anime-api backend.
 */

import { DebridAdapter } from '@/utils/adapters/debridAdapter';
import { DirectStreamingAdapter } from '@/utils/adapters/directAdapter';
import { KuhiAnimeApiAdapter } from '@/utils/adapters/kuhiAdapter';
import { LocalTorrentAdapter } from '@/utils/adapters/localTorrentAdapter';
import { RealDebridAdapter } from '@/utils/adapters/realDebridAdapter';
import type { DebridProviderId } from '@/utils/debrid/types';
import type { DirectProviderId, DirectSubtitle } from '@/utils/direct/types';
import type { TorrentSearchPrefs } from '@/utils/torrent/types';

export type StreamingAdapterKey =
  | DebridProviderId
  | 'torrent'
  | 'direct'
  | 'kuhi';

export type StreamingMode = 'auto' | 'torrent' | 'debrid' | 'direct' | 'kuhi';

export interface StreamingSearchResult {
  id: string;
  title?: string;
  url?: string;
  image?: string;
  releaseDate?: string;
  subOrDub?: string;
}

export interface StreamingSearchResponse {
  results: StreamingSearchResult[];
  currentPage?: number;
  hasNextPage?: boolean;
}

export interface StreamSource {
  url: string;
  quality: string;
  isM3U8: boolean;
  streamType?: 'hls' | 'dash' | 'mp4' | 'embed';
  referer?: string;
  headers?: { Referer?: string; 'User-Agent'?: string; Origin?: string; [k: string]: string | undefined } | null;
}

export interface StreamResult {
  sources: StreamSource[];
  headers?: { Referer?: string; 'User-Agent'?: string; Origin?: string; [k: string]: string | undefined } | null;
  episodeImage?: string | null;
  providerId?: string;
  providerName?: string;
  subtitles?: DirectSubtitle[];
  torrentInfoHash?: string;
}

export interface FetchStreamOptions {
  dub?: boolean;
  titleRomaji?: string;
  titleEnglish?: string;
  magnet?: string;
  torrentHash?: string;
  anilistId?: number;
  malId?: number;
  format?: string | null;
  status?: string | null;
  episodes?: number | null;
  seasonYear?: number | null;
  directProvider?: DirectProviderId | 'auto';
  /** Direct providers to skip (already failed to play). */
  excludeProviders?: DirectProviderId[];
  /** Resolve progress (direct race): providers finished / total. */
  onProgress?: (progress: { done: number; total: number }) => void;
}

export interface StreamingSearchOptions {
  malId?: number;
}

export interface IStreamingApi {
  search(query: string, page?: number, options?: StreamingSearchOptions): Promise<StreamingSearchResponse>;
  fetchStream(
    animeId: string,
    episodeNumber: number,
    options?: FetchStreamOptions
  ): Promise<StreamResult>;
  readonly hasProviderChoice: boolean;
}

export interface CreateStreamingApiOptions {
  adapterKey?: StreamingAdapterKey;
  realDebridToken?: string;
  debridToken?: string;
  debridProvider?: DebridProviderId;
  torrentPrefs?: Partial<TorrentSearchPrefs>;
  enabledDirectProviders?: DirectProviderId[];
  preferredDirectProvider?: DirectProviderId | 'auto';
  kuhiApiUrl?: string;
}

type AdapterFactory = (options: CreateStreamingApiOptions) => IStreamingApi;

const adapterRegistry: Record<string, AdapterFactory> = {};

export function registerStreamingAdapter(key: string, factory: AdapterFactory): void {
  adapterRegistry[key] = factory;
}

function getAdapter(key: string): AdapterFactory {
  const factory = adapterRegistry[key];
  if (!factory) {
    throw new Error(
      `Unknown streaming adapter: ${key}. Registered: ${Object.keys(adapterRegistry).join(', ') || 'none'}.`
    );
  }
  return factory;
}

export function getRegisteredStreamingAdapters(): string[] {
  return Object.keys(adapterRegistry);
}

export function createStreamingApi(options: CreateStreamingApiOptions): IStreamingApi {
  const key = options.adapterKey ?? options.debridProvider ?? 'realdebrid';
  return getAdapter(key)(options);
}

registerStreamingAdapter('realdebrid', (opts) => {
  const token = (opts.debridToken ?? opts.realDebridToken ?? '').trim();
  return new RealDebridAdapter(token, opts.torrentPrefs);
});

registerStreamingAdapter('alldebrid', (opts) => {
  const token = (opts.debridToken ?? '').trim();
  return new DebridAdapter('alldebrid', token, opts.torrentPrefs);
});

registerStreamingAdapter('torbox', (opts) => {
  const token = (opts.debridToken ?? '').trim();
  return new DebridAdapter('torbox', token, opts.torrentPrefs);
});

registerStreamingAdapter('premiumize', (opts) => {
  const token = (opts.debridToken ?? '').trim();
  return new DebridAdapter('premiumize', token, opts.torrentPrefs);
});

registerStreamingAdapter('torrent', (opts) => {
  return new LocalTorrentAdapter(opts.torrentPrefs);
});

registerStreamingAdapter('direct', (opts) => {
  return new DirectStreamingAdapter({
    enabledProviders: opts.enabledDirectProviders,
    preferredProvider: opts.preferredDirectProvider,
    preferSub: opts.torrentPrefs?.preferSub,
  });
});

registerStreamingAdapter('kuhi', (opts) => {
  const url = opts.kuhiApiUrl?.trim() ?? '';
  return new KuhiAnimeApiAdapter(url, opts.preferredDirectProvider);
});
