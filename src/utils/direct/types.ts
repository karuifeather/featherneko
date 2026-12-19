/**
 * Shared types and catalog for native direct anime streaming providers.
 * Ported & adapted from aryaniiil/anime-api (Kuhi) into React Native TypeScript.
 */

export type DirectProviderId =
  | 'anineko'
  | 'anizone'
  | 'anikoto'
  | 'reanime'
  | 'aniwaves'
  | 'kaa'
  | 'anibd'
  | 'animegg'
  | 'mkissa'
  | 'animeonsen';

export type DirectStreamType = 'hls' | 'mp4' | 'dash' | 'embed';

export interface DirectSubtitle {
  url: string;
  label: string;
  srclang: string;
  format?: string;
  default?: boolean;
  headers?: Record<string, string>;
}

export interface DirectStream {
  url: string;
  type: DirectStreamType;
  server: string;
  audio: 'sub' | 'dub';
  quality?: string;
  referer?: string;
  headers?: Record<string, string>;
  embed?: string;
  subtitles?: DirectSubtitle[];
  priority?: number;
  isActive?: boolean;
}

export interface DirectProviderMeta {
  id: DirectProviderId;
  name: string;
  description: string;
  defaultEnabled: boolean;
  supportsDub: boolean;
  streamTypes: DirectStreamType[];
}

export interface AniZipEpisodeInfo {
  title?: { en?: string; 'x-jat'?: string; ja?: string };
  runtime?: number;
  length?: number;
  overview?: string;
  summary?: string;
  image?: string;
  airdate?: string;
  aired?: string;
  filler?: boolean;
}

export interface AniZipMappingData {
  titles?: Record<string, string>;
  episodes?: Record<string, AniZipEpisodeInfo>;
  images?: { cover?: string };
  mappings?: Record<string, unknown>;
}

export interface DirectMediaInfo {
  id: number;
  idMal?: number | null;
  title: {
    english?: string | null;
    romaji?: string | null;
    native?: string | null;
  };
  synonyms?: string[];
  format?: string | null;
  status?: string | null;
  episodes?: number | null;
  seasonYear?: number | null;
  startDate?: { year?: number | null } | null;
}

export interface DirectContext {
  media: DirectMediaInfo;
  anizip: AniZipMappingData | null;
  /**
   * Private-area playback only: lets providers that have an adult catalogue include it, and
   * keeps their identity lookups in memory (no persistent show-match cache). Default false.
   */
  allowAdult?: boolean;
}

export interface DirectProviderModule {
  readonly id: DirectProviderId;
  watch(
    anilistId: number,
    audio: 'sub' | 'dub' | 'all',
    episode: number,
    ctx?: DirectContext
  ): Promise<DirectStream[]>;
}

export interface DirectRaceResult {
  provider: DirectProviderId;
  defaultProvider: DirectProviderId;
  requestedProvider?: DirectProviderId;
  streams: DirectStream[];
  subtitles: DirectSubtitle[];
  timings: Record<string, { seconds: number; ok: boolean }>;
}

export interface DirectProviderStats {
  avgSeconds: number | null;
  failures: number;
}
