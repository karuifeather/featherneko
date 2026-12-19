/**
 * Shared HTTP client for direct anime streaming providers.
 * On native, calls provider endpoints directly with custom Referer/Origin/Cookie headers.
 * On web, routes through stream-proxy `/direct-fetch` to bypass browser CORS and forbidden headers.
 */

import axios, { type AxiosResponse } from 'axios';
import { Platform } from 'react-native';
import { ensureLocalServerStarted, isLocalServerAvailable } from '@/utils/localServer';
import { getDirectFetchProxyUrl } from '@/utils/streamingEnv';
import { readLocalText } from '@/downloads/storage';

export const DIRECT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface DirectHttpResponse {
  status: number;
  text: string;
  setCookies: string[];
}

function buildRequestConfig(
  url: string,
  headers: Record<string, string> | undefined,
  timeout: number
): { targetUrl: string; headers: Record<string, string>; timeout: number } {
  const proxy = Platform.OS === 'web' || isLocalServerAvailable() ? getDirectFetchProxyUrl() : null;
  if (proxy) {
    const outHeaders: Record<string, string> = {};
    if (headers && Object.keys(headers).length > 0) {
      outHeaders['x-proxy-headers'] = JSON.stringify(headers);
    }
    return {
      targetUrl: `${proxy}?url=${encodeURIComponent(url)}`,
      headers: outHeaders,
      timeout,
    };
  }

  return {
    targetUrl: url,
    headers: {
      'User-Agent': DIRECT_UA,
      'Accept-Language': 'en-US,en;q=0.9',
      ...(headers ?? {}),
    },
    timeout,
  };
}

function extractSetCookies(res: AxiosResponse): string[] {
  const raw = res.headers?.['set-cookie'] ?? res.headers?.['x-proxy-set-cookie'];
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === 'string' && raw) {
    return raw.split(/,(?=[^;,]+?=)/);
  }
  return [];
}

export async function directRequestFull(
  url: string,
  options: {
    method?: 'GET' | 'POST' | 'HEAD';
    headers?: Record<string, string>;
    jsonBody?: unknown;
    body?: string;
    timeoutMs?: number;
  } = {}
): Promise<DirectHttpResponse> {
  const method = options.method ?? 'GET';
  const reqHeaders = { ...(options.headers ?? {}) };
  let data: unknown;
  if (options.jsonBody !== undefined) {
    data = JSON.stringify(options.jsonBody);
    if (!reqHeaders['Content-Type'] && !reqHeaders['content-type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }
  } else if (options.body !== undefined) {
    data = options.body;
  }

  if (Platform.OS === 'android') {
    await ensureLocalServerStarted();
  }

  const cfg = buildRequestConfig(url, reqHeaders, options.timeoutMs ?? 20000);
  const res = await axios.request<string>({
    url: cfg.targetUrl,
    method,
    headers: cfg.headers,
    data,
    timeout: cfg.timeout,
    responseType: 'text',
    transformResponse: [(payload) => payload],
    validateStatus: () => true,
  });

  const text = typeof res.data === 'string' ? res.data : String(res.data ?? '');
  return {
    status: res.status,
    text,
    setCookies: extractSetCookies(res),
  };
}

export async function directFetchText(
  url: string,
  headers?: Record<string, string>,
  timeoutMs = 20000
): Promise<string> {
  // Downloaded subtitles / playlists: read from disk (never through the local proxy).
  if (/^file:\/\//i.test(url)) return readLocalText(url);
  const res = await directRequestFull(url, {
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      ...(headers ?? {}),
    },
    timeoutMs,
  });
  if (res.status !== 200) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.text;
}

export async function directFetchJson<T = unknown>(
  url: string,
  headers?: Record<string, string>,
  timeoutMs = 20000
): Promise<T> {
  const res = await directRequestFull(url, {
    headers: {
      Accept: 'application/json, text/plain, */*',
      ...(headers ?? {}),
    },
    timeoutMs,
  });
  if (res.status !== 200) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return JSON.parse(res.text) as T;
}

export async function directPostJson<T = unknown>(
  url: string,
  jsonBody: unknown,
  headers?: Record<string, string>,
  timeoutMs = 20000
): Promise<T> {
  const res = await directRequestFull(url, {
    method: 'POST',
    jsonBody,
    headers: {
      Accept: 'application/json, text/plain, */*',
      ...(headers ?? {}),
    },
    timeoutMs,
  });
  if (res.status !== 200) {
    throw new Error(`HTTP ${res.status} posting ${url}`);
  }
  return JSON.parse(res.text) as T;
}

export async function directHeadOk(
  url: string,
  headers?: Record<string, string>,
  timeoutMs = 12000
): Promise<boolean> {
  try {
    const res = await directRequestFull(url, { method: 'HEAD', headers, timeoutMs });
    return res.status > 0 && res.status < 400;
  } catch {
    return false;
  }
}
