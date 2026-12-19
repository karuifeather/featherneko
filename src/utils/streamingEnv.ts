/**
 * Resolve streaming-related values from .env (build-time) with Settings overrides.
 */
import { Platform } from 'react-native';
import {
  ALLDEBRID_API_TOKEN,
  ANIMEAPI_URL,
  KUHI_API_URL,
  NYAA_PROXY_URL,
  PREMIUMIZE_API_TOKEN,
  REALDEBRID_API_TOKEN,
  REALDEBRID_PROXY_URL,
  STREAM_PROXY_URL,
  TORBOX_API_TOKEN,
} from '@env';
import type { DebridProviderId } from '@/utils/debrid/types';
import { getLocalServerOrigin } from '@/utils/localServer';

const RD_API_DIRECT = 'https://api.real-debrid.com/rest/1.0';
const AD_API_DIRECT = 'https://api.alldebrid.com';
const TB_API_DIRECT = 'https://api.torbox.app/v1/api';
const PM_API_DIRECT = 'https://www.premiumize.me/api';

function devProxyOrigin(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.hostname) {
    const host = window.location.hostname;
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      return `http://${host}:3333`;
    }
  }
  return 'http://localhost:3333';
}

function originFromUrl(raw: string | undefined): string | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

function activeLocalServerOrigin(): string | null {
  if (Platform.OS !== 'android') return null;
  return getLocalServerOrigin();
}

/** Shared stream-proxy origin (in-phone LocalServer on Android, localhost:3333 in web dev) for proxy routes. */
export function getStreamProxyOrigin(): string | null {
  const localOrigin = activeLocalServerOrigin();
  if (localOrigin) return localOrigin;

  if (Platform.OS === 'android') {
    return null;
  }

  const fromStream = originFromUrl(STREAM_PROXY_URL);
  if (fromStream) return fromStream;

  const fromNyaa = originFromUrl(NYAA_PROXY_URL);
  if (fromNyaa) return fromNyaa;

  const fromRd = originFromUrl(REALDEBRID_PROXY_URL);
  if (fromRd) return fromRd;

  if (Platform.OS === 'web' && __DEV__) {
    return devProxyOrigin();
  }

  return null;
}

/** Settings token wins; env REALDEBRID_API_TOKEN is dev-only fallback. */
export function getRealDebridToken(settingsToken: string): string {
  const fromSettings = typeof settingsToken === 'string' ? settingsToken.trim() : '';
  if (fromSettings) return fromSettings;
  return REALDEBRID_API_TOKEN?.trim() ?? '';
}

const ENV_DEBRID_TOKENS: Record<DebridProviderId, string | undefined> = {
  realdebrid: REALDEBRID_API_TOKEN,
  alldebrid: ALLDEBRID_API_TOKEN,
  torbox: TORBOX_API_TOKEN,
  premiumize: PREMIUMIZE_API_TOKEN,
};

/** Resolve active token for any debrid provider (Settings wins over .env dev fallback). */
export function getDebridToken(
  provider: DebridProviderId,
  settingsTokens?: Partial<Record<DebridProviderId, string>>,
  legacyRealDebridToken?: string
): string {
  const fromMap = settingsTokens?.[provider]?.trim() ?? '';
  if (fromMap) return fromMap;
  if (provider === 'realdebrid') {
    const fromLegacy = legacyRealDebridToken?.trim() ?? '';
    if (fromLegacy) return fromLegacy;
  }
  return ENV_DEBRID_TOKENS[provider]?.trim() ?? '';
}

/** Resolve optional Kuhi / anime-api server base URL. */
export function getKuhiApiBaseUrl(settingsUrl?: string): string {
  const fromSettings = typeof settingsUrl === 'string' ? settingsUrl.trim() : '';
  if (fromSettings) return fromSettings.replace(/\/+$/, '');
  const fromKuhi = typeof KUHI_API_URL === 'string' ? KUHI_API_URL.trim() : '';
  if (fromKuhi) return fromKuhi.replace(/\/+$/, '');
  const fromLegacy = typeof ANIMEAPI_URL === 'string' ? ANIMEAPI_URL.trim() : '';
  return fromLegacy ? fromLegacy.replace(/\/+$/, '') : '';
}

export function isUsingRealDebridProxy(): boolean {
  return getRealDebridApiBaseUrl() !== RD_API_DIRECT;
}

/**
 * Real-Debrid REST base URL. On web, use local stream-proxy — browsers cannot call RD directly (CORS).
 * On Android native, never fall back to dev .env proxy URLs (Tailscale/localhost) so standalone APKs
 * always reach Real-Debrid directly over HTTPS (with automatic in-phone OkHttp server fallback).
 */
export function getRealDebridApiBaseUrl(): string {
  if (Platform.OS === 'android') {
    return RD_API_DIRECT;
  }

  const explicit = REALDEBRID_PROXY_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');

  const origin = getStreamProxyOrigin();
  if (origin) return `${origin}/realdebrid`;

  if (Platform.OS === 'web') {
    const nyaa = NYAA_PROXY_URL?.trim();
    if (nyaa) {
      return nyaa.replace(/\/nyaa\/?$/i, '/realdebrid').replace(/\/+$/, '');
    }
  }

  return RD_API_DIRECT;
}

export function getAllDebridApiBaseUrl(): string {
  if (Platform.OS === 'android') {
    return AD_API_DIRECT;
  }
  const origin = getStreamProxyOrigin();
  if (origin) return `${origin}/alldebrid`;
  return AD_API_DIRECT;
}

export function getTorboxApiBaseUrl(): string {
  if (Platform.OS === 'android') {
    return TB_API_DIRECT;
  }
  const origin = getStreamProxyOrigin();
  if (origin) return `${origin}/torbox/v1/api`;
  return TB_API_DIRECT;
}

export function getPremiumizeApiBaseUrl(): string {
  if (Platform.OS === 'android') {
    return PM_API_DIRECT;
  }
  const origin = getStreamProxyOrigin();
  if (origin) return `${origin}/premiumize`;
  return PM_API_DIRECT;
}

/** Generic torrent indexer fetch via stream-proxy (web CORS bypass). */
export function getTorrentFetchProxyUrl(): string | null {
  const origin = getStreamProxyOrigin();
  if (origin) return `${origin}/torrent-fetch`;

  if (Platform.OS === 'web' && __DEV__) {
    return `${devProxyOrigin()}/torrent-fetch`;
  }

  return null;
}

/** Generic direct streaming provider fetch via stream-proxy (web CORS bypass). */
export function getDirectFetchProxyUrl(): string | null {
  const origin = getStreamProxyOrigin();
  if (origin) return `${origin}/direct-fetch`;

  if (Platform.OS === 'web' && __DEV__) {
    return `${devProxyOrigin()}/direct-fetch`;
  }

  return null;
}

/** Stream proxy endpoint URL (`/proxy`) for HLS/segment CORS + referer forwarding. */
export function getStreamProxyEndpointUrl(): string {
  const localOrigin = activeLocalServerOrigin();
  if (localOrigin) return `${localOrigin}/proxy`;
  if (Platform.OS === 'android') return '';
  const explicit = typeof STREAM_PROXY_URL === 'string' ? STREAM_PROXY_URL.trim() : '';
  if (explicit) return explicit.replace(/\/+$/, '');
  const origin = getStreamProxyOrigin();
  if (origin) return `${origin}/proxy`;
  return '';
}

export interface StreamProxyHeaders {
  Referer?: string;
  Origin?: string;
  'User-Agent'?: string;
  Authorization?: string;
  [key: string]: string | undefined;
}

function hasCustomStreamHeaders(headers: StreamProxyHeaders | null | undefined): boolean {
  if (!headers) return false;
  return Boolean(
    headers.Referer?.trim() ||
      headers.Origin?.trim() ||
      headers['User-Agent']?.trim() ||
      headers.Authorization?.trim()
  );
}

export interface ProxyStreamOptions {
  explicitProxyUrl?: string;
  webProxyEndpointUrl?: string;
  streamType?: 'hls' | 'dash' | 'mp4' | 'embed';
}

function isLocalLoopbackStream(streamUrl: string): boolean {
  return /^http:\/\/127\.0\.0\.1:\d+\/torrent\//i.test(streamUrl);
}

/**
 * Wrap a stream URL in `/proxy` when `STREAM_PROXY_URL` is configured, when running
 * on Android with the in-phone LocalServer (for HLS or header-locked streams), or
 * on Web for HLS manifests or header-locked (`Referer`/`Origin`/`User-Agent`) MP4s.
 */
export function maybeProxyStreamUrl(
  streamUrl: string,
  headers: StreamProxyHeaders | null | undefined,
  isM3U8: boolean,
  options?: ProxyStreamOptions
): { url: string; clearHeaders: boolean } {
  if (isLocalLoopbackStream(streamUrl)) {
    return { url: streamUrl, clearHeaders: false };
  }
  // Downloaded episode on disk: played directly, no proxy and no request headers.
  if (/^file:\/\//i.test(streamUrl)) {
    return { url: streamUrl, clearHeaders: true };
  }

  const localOrigin = activeLocalServerOrigin();
  const hasExplicitOpt = options?.explicitProxyUrl !== undefined;
  const rawExplicit = hasExplicitOpt
    ? options.explicitProxyUrl ?? ''
    : localOrigin || Platform.OS === 'android'
      ? ''
      : typeof STREAM_PROXY_URL === 'string'
        ? STREAM_PROXY_URL
        : '';
  const explicitProxy = rawExplicit.trim().replace(/\/?$/, '');
  const needsAutoProxy =
    (Platform.OS === 'web' || Boolean(localOrigin)) &&
    (isM3U8 || hasCustomStreamHeaders(headers));
  const autoProxy = needsAutoProxy
    ? (options?.webProxyEndpointUrl ?? getStreamProxyEndpointUrl()).trim().replace(/\/?$/, '')
    : '';
  const proxyBase = explicitProxy || autoProxy;
  if (!proxyBase) return { url: streamUrl, clearHeaders: false };
  // Native Android ExoPlayer handles DASH manifests & segment relative URLs directly with custom headers;
  // proxying only the .mpd without rewriting relative BaseURLs breaks segment fetches.
  if (Platform.OS !== 'web' && !explicitProxy && options?.streamType === 'dash') {
    return { url: streamUrl, clearHeaders: false };
  }
  if (streamUrl === proxyBase || streamUrl.startsWith(`${proxyBase}?`)) {
    return { url: streamUrl, clearHeaders: true };
  }

  const params = [`url=${encodeURIComponent(streamUrl)}`];
  if (headers?.Referer) params.push(`referer=${encodeURIComponent(headers.Referer)}`);
  if (headers?.Origin) params.push(`origin=${encodeURIComponent(headers.Origin)}`);
  if (headers?.['User-Agent']) params.push(`ua=${encodeURIComponent(headers['User-Agent'])}`);
  if (headers?.Authorization) params.push(`auth=${encodeURIComponent(headers.Authorization)}`);
  return {
    url: `${proxyBase}?${params.join('&')}`,
    clearHeaders: true,
  };
}

/** Nyaa search base URL via proxy, or null for direct nyaa.si. */
export function getNyaaProxyBaseUrl(): string | null {
  const localOrigin = activeLocalServerOrigin();
  if (localOrigin) return `${localOrigin}/nyaa`;

  if (Platform.OS === 'android') {
    return null;
  }

  const explicit = NYAA_PROXY_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');

  const origin = getStreamProxyOrigin();
  if (origin) return `${origin}/nyaa`;

  if (Platform.OS === 'web' && __DEV__) {
    return `${devProxyOrigin()}/nyaa`;
  }

  return null;
}
