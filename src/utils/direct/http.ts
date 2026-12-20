/**
 * Shared HTTP client for direct anime streaming providers.
 * On native, calls provider endpoints directly with custom Referer/Origin/Cookie headers.
 * On web, routes through stream-proxy `/direct-fetch` to bypass browser CORS and forbidden headers.
 *
 * Every request goes through the same runner as metadata requests (runSourceRequest): per-source
 * budget, health reporting and the persisted circuit breaker. Provider hosts are their own source
 * (`provider:<host>`, see directSourceForUrl) so a dead provider fails fast without touching the
 * others; ani.zip is 'anizip'. 5xx answers count toward the breaker; 4xx (incl. 429) are returned
 * to the caller unchanged and never pause a host's budget.
 */

import axios, { type AxiosResponse } from 'axios';
import { Platform } from 'react-native';
import { ensureLocalServerStarted, isLocalServerAvailable } from '@/utils/localServer';
import { getDirectFetchProxyUrl } from '@/utils/streamingEnv';
import { readLocalText } from '@/downloads/storage';
import { runSourceRequest } from '@/cache/net/sourceRequest';
import type { NetSource } from '@/cache/source/sourceConfig';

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

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '10.0.2.2']);

/** Hosts that belong to a named metadata source rather than a provider host. */
const HOST_SOURCES: Record<string, NetSource> = {
  'api.ani.zip': 'anizip',
};

/**
 * The runner source for a direct request URL: a named source for known hosts, `provider:<host>`
 * otherwise, null for local / loopback URLs (local files, the in-phone server) which bypass it.
 */
export function directSourceForUrl(url: string): NetSource | null {
  const m = /^https?:\/\/([^/?#:]+|\[[^\]]+\])/i.exec(url);
  if (!m) return null;
  const host = m[1].toLowerCase().replace(/^www\./, '');
  if (LOOPBACK_HOSTS.has(host)) return null;
  return HOST_SOURCES[host] ?? `provider:${host}`;
}

/** Thrown inside the runner so a 5xx counts toward the breaker; converted back to a response. */
class DirectServerError extends Error {
  constructor(readonly result: DirectHttpResponse & { headers?: unknown }) {
    super(`HTTP ${result.status}`);
  }
  get response() {
    return { status: this.result.status, headers: this.result.headers };
  }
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
    /**
     * Runner source. Default: derived from the URL (directSourceForUrl). null = bypass the runner
     * (CDN reads such as subtitles / playlists, or callers that already wrap the request).
     */
    source?: NetSource | null;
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
  const send = async (): Promise<DirectHttpResponse & { headers?: unknown }> => {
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
    return { status: res.status, text, setCookies: extractSetCookies(res) };
  };

  const source = options.source === undefined ? directSourceForUrl(url) : options.source;
  if (!source) return send();
  try {
    return await runSourceRequest({ source, namespace: 'DIRECT_HTTP' }, async () => {
      const r = await send();
      if (r.status >= 500) throw new DirectServerError(r);
      return r;
    });
  } catch (err) {
    // The server answered: hand the 5xx back like any other status (callers decide).
    if (err instanceof DirectServerError) return err.result;
    throw err;
  }
}

export async function directFetchText(
  url: string,
  headers?: Record<string, string>,
  timeoutMs = 20000,
  opts: { source?: NetSource | null } = {}
): Promise<string> {
  // Downloaded subtitles / playlists: read from disk (never through the local proxy).
  if (/^file:\/\//i.test(url)) return readLocalText(url);
  const res = await directRequestFull(url, {
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      ...(headers ?? {}),
    },
    timeoutMs,
    source: opts.source,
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
