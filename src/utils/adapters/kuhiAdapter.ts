/**
 * Remote Kuhi / aryaniiil/anime-api backend adapter.
 * Calls GET /anime/extract/{anilistId}?e=...&type=...&provider=...
 */

import axios from 'axios';
import { Platform } from 'react-native';
import type {
  FetchStreamOptions,
  IStreamingApi,
  StreamResult,
  StreamSource,
  StreamingSearchResponse,
} from '@/utils/streamingApi';

interface KuhiStreamItem {
  url?: string;
  type?: string;
  server?: string;
  quality?: string;
  audio?: string;
  referer?: string;
  headers?: Record<string, string>;
}

interface KuhiSubtitleItem {
  url?: string;
  label?: string;
  srclang?: string;
  format?: string;
  default?: boolean;
}

interface KuhiExtractResponse {
  provider?: string;
  defaultProvider?: string;
  streams?: KuhiStreamItem[];
  subtitles?: KuhiSubtitleItem[];
}

export interface KuhiProvidersStatus {
  defaultProvider?: string;
  ranking?: string[];
  available?: string[];
  latency?: Record<string, { avg_seconds?: number | null; failures?: number }>;
}

export async function fetchKuhiProvidersStatus(baseUrl: string): Promise<KuhiProvidersStatus> {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (!clean) throw new Error('Enter a Kuhi / anime-api server URL first.');
  const { data } = await axios.get<KuhiProvidersStatus>(`${clean}/anime/providers/status`, {
    timeout: 12000,
  });
  return data;
}

export class KuhiAnimeApiAdapter implements IStreamingApi {
  readonly hasProviderChoice = true;

  constructor(
    private readonly baseUrl: string,
    private readonly preferredProvider?: string
  ) {}

  async search(query: string, page = 1): Promise<StreamingSearchResponse> {
    const clean = this.baseUrl.trim().replace(/\/+$/, '');
    if (!clean) throw new Error('Kuhi / anime-api URL is not configured.');

    const { data } = await axios.get<{
      page?: number;
      hasNextPage?: boolean;
      results?: {
        id: number;
        title?: { english?: string; romaji?: string };
        coverImage?: { large?: string };
        seasonYear?: number;
      }[];
    }>(`${clean}/anime/search`, {
      params: { query, page, per_page: 20 },
      timeout: 15000,
    });

    return {
      results: (data?.results ?? []).map((item) => ({
        id: String(item.id),
        title: item.title?.english || item.title?.romaji || String(item.id),
        image: item.coverImage?.large,
        releaseDate: item.seasonYear ? String(item.seasonYear) : undefined,
      })),
      currentPage: data?.page ?? page,
      hasNextPage: Boolean(data?.hasNextPage),
    };
  }

  async fetchStream(
    animeId: string,
    episodeNumber: number,
    options?: FetchStreamOptions
  ): Promise<StreamResult> {
    const clean = this.baseUrl.trim().replace(/\/+$/, '');
    if (!clean) throw new Error('Kuhi / anime-api URL is not configured in Settings.');

    const lookup =
      options?.anilistId && options.anilistId > 0
        ? String(options.anilistId)
        : options?.titleEnglish || options?.titleRomaji || animeId;

    const params: Record<string, string | number> = {
      e: episodeNumber,
      type: options?.dub ? 'dub' : 'sub',
    };
    const prov = options?.directProvider ?? this.preferredProvider;
    if (prov && prov !== 'auto') {
      params.provider = prov;
    }

    const { data } = await axios.get<KuhiExtractResponse>(
      `${clean}/anime/extract/${encodeURIComponent(lookup)}`,
      { params, timeout: 45000 }
    );

    const rawStreams = Array.isArray(data?.streams) ? data.streams : [];
    const playable = rawStreams.filter((s) => {
      if (!s.url) return false;
      const t = (s.type || '').toLowerCase();
      if (t === 'hls' || t === 'mp4') return true;
      if (t === 'dash') return Platform.OS === 'android';
      return false;
    });

    if (!playable.length) {
      throw new Error('Kuhi anime-api returned no playable HLS/MP4 streams.');
    }

    const sources: StreamSource[] = playable.map((s) => {
      const url = String(s.url);
      const ref = s.referer;
      const headers =
        s.headers ?? (ref ? { Referer: ref, Origin: ref.replace(/\/+$/, '') } : undefined);
      return {
        url,
        quality: s.quality ? `${s.server || 'Kuhi'} · ${s.quality}` : s.server || 'default',
        isM3U8: (s.type || '').toLowerCase() === 'hls' || url.includes('.m3u8'),
        referer: ref,
        headers,
      };
    });

    const first = sources[0];
    return {
      sources,
      headers: first?.headers ?? null,
      providerId: data?.provider,
      providerName: data?.provider ? `Kuhi · ${data.provider}` : 'Kuhi API',
      subtitles: (data?.subtitles ?? [])
        .filter((s) => Boolean(s.url))
        .map((s) => ({
          url: String(s.url),
          label: s.label || 'Subtitle',
          srclang: s.srclang || 'en',
          format: s.format || 'vtt',
          default: Boolean(s.default),
        })),
    };
  }
}
