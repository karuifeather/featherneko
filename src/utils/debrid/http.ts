import { AxiosError, AxiosInstance, AxiosRequestConfig } from 'axios';
import { Platform } from 'react-native';

import {
  ensureLocalServerStarted,
  getLocalServerOrigin,
  isLocalServerAvailable,
} from '../localServer';

export type DebridRoutePrefix = 'realdebrid' | 'alldebrid' | 'torbox' | 'premiumize';

const PROVIDER_HOSTS: Record<DebridRoutePrefix, string> = {
  realdebrid: 'api.real-debrid.com',
  alldebrid: 'api.alldebrid.com',
  torbox: 'api.torbox.app',
  premiumize: 'www.premiumize.me',
};

const LOCAL_ROUTE_PREFIXES: Record<DebridRoutePrefix, string> = {
  realdebrid: 'realdebrid',
  alldebrid: 'alldebrid',
  torbox: 'torbox/v1/api',
  premiumize: 'premiumize',
};

export function isAxiosLikeError(err: unknown): err is AxiosError {
  if (typeof err !== 'object' || err === null) return false;
  const candidate = err as Partial<AxiosError>;
  return Boolean(
    candidate.isAxiosError ||
      candidate.response !== undefined ||
      candidate.code !== undefined
  );
}

function buildUrlWithParams(
  baseUrl: string,
  path: string,
  params?: Record<string, string | number | boolean | undefined | null>
): string {
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const full = `${normalizedBase}${normalizedPath}`;
  if (!params) return full;
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) {
      search.append(k, String(v));
    }
  }
  const qs = search.toString();
  if (!qs) return full;
  return full.includes('?') ? `${full}&${qs}` : `${full}?${qs}`;
}

export function isNetworkLevelError(err: unknown): boolean {
  if (!isAxiosLikeError(err)) return false;
  return err.code === 'ERR_NETWORK' || err.message === 'Network Error' || !err.response;
}

function encodeBodyForFetch(data: unknown): { body?: string | FormData; contentType?: string } {
  if (data === undefined || data === null) return {};
  if (typeof data === 'string') return { body: data };
  if (typeof FormData !== 'undefined' && data instanceof FormData) {
    return { body: data };
  }
  if (typeof URLSearchParams !== 'undefined' && data instanceof URLSearchParams) {
    return {
      body: data.toString(),
      contentType: 'application/x-www-form-urlencoded; charset=utf-8',
    };
  }
  if (typeof data === 'object') {
    return {
      body: JSON.stringify(data),
      contentType: 'application/json',
    };
  }
  return { body: String(data) };
}

async function fetchJson<T>(
  url: string,
  method: string,
  headers: Record<string, string>,
  data: unknown,
  timeoutMs: number
): Promise<{ status: number; data: T }> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const { body, contentType } = encodeBodyForFetch(data);
    const mergedHeaders: Record<string, string> = {
      Accept: 'application/json',
      ...headers,
    };
    if (contentType && !mergedHeaders['Content-Type'] && !mergedHeaders['content-type']) {
      mergedHeaders['Content-Type'] = contentType;
    }

    const res = await fetch(url, {
      method: method.toUpperCase(),
      headers: mergedHeaders,
      ...(method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD' && body !== undefined
        ? { body }
        : {}),
      ...(controller ? { signal: controller.signal } : {}),
    });

    const rawText = await res.text();
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = rawText;
      }
    }

    if (!res.ok) {
      const err = new Error(
        typeof (parsed as { error?: string })?.error === 'string'
          ? (parsed as { error: string }).error
          : `Request failed with status ${res.status}`
      ) as AxiosError;
      err.isAxiosError = true;
      err.code = res.status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST';
      err.response = {
        status: res.status,
        statusText: res.statusText || '',
        headers: {},
        config: {} as AxiosRequestConfig as never,
        data: parsed,
      };
      throw err;
    }

    return { status: res.status, data: parsed as T };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runPrimaryAxios<T>(client: AxiosInstance, config: AxiosRequestConfig): Promise<T> {
  const method = (config.method || 'GET').toUpperCase();
  const path = config.url || '/';
  const extraConfig: AxiosRequestConfig | undefined =
    config.params !== undefined ? { params: config.params } : undefined;

  if (method === 'GET' && typeof client.get === 'function') {
    const res = extraConfig
      ? await client.get<T>(path, extraConfig)
      : await client.get<T>(path);
    return res.data;
  }
  if (method === 'POST' && typeof client.post === 'function') {
    const res = extraConfig
      ? await client.post<T>(path, config.data, extraConfig)
      : await client.post<T>(path, config.data);
    return res.data;
  }
  const res = await client.request<T>(config);
  return res.data;
}

/**
 * Executes a Debrid API request using the primary Axios client and, on React Native
 * Android/iOS when XHR fails at the network layer, automatically falls back to
 * Android's local OkHttp proxy server (`127.0.0.1:<port>/{provider}`) or `fetch`
 * so TLS/XHR quirks never fail silently as an opaque "Network Error".
 */
export async function executeDebridRequest<T>(
  client: AxiosInstance,
  provider: DebridRoutePrefix,
  config: AxiosRequestConfig
): Promise<T> {
  try {
    return await runPrimaryAxios<T>(client, config);
  } catch (err) {
    if (!isNetworkLevelError(err) || Platform.OS === 'web') {
      throw err;
    }
    if (typeof fetch !== 'function' && !(Platform.OS === 'android' && isLocalServerAvailable())) {
      throw err;
    }

    const baseHeaders: Record<string, string> = {};
    const commonHeaders = client.defaults?.headers?.common;
    if (commonHeaders && typeof commonHeaders === 'object') {
      for (const [k, v] of Object.entries(commonHeaders)) {
        if (typeof v === 'string') baseHeaders[k] = v;
      }
    }
    const defaultHeaders = client.defaults?.headers as Record<string, unknown> | undefined;
    if (defaultHeaders && typeof defaultHeaders.Authorization === 'string') {
      baseHeaders.Authorization = defaultHeaders.Authorization;
    }
    if (config.headers && typeof config.headers === 'object') {
      for (const [k, v] of Object.entries(config.headers)) {
        if (typeof v === 'string') baseHeaders[k] = v;
      }
    }

    const method = (config.method || 'GET').toUpperCase();
    const path = config.url || '/';
    const params = config.params as
      | Record<string, string | number | boolean | undefined | null>
      | undefined;
    const timeoutMs = config.timeout ?? client.defaults?.timeout ?? 25000;

    // 1. Prefer Android in-phone OkHttp server route (clean TLS, no XHR quirks, logs in Live Monitor)
    if (Platform.OS === 'android' && isLocalServerAvailable()) {
      const started = await ensureLocalServerStarted();
      const localOrigin = started?.origin ?? getLocalServerOrigin();
      if (localOrigin) {
        const localUrl = buildUrlWithParams(
          `${localOrigin}/${LOCAL_ROUTE_PREFIXES[provider]}`,
          path,
          params
        );
        try {
          const fallbackRes = await fetchJson<T>(
            localUrl,
            method,
            baseHeaders,
            config.data,
            timeoutMs
          );
          return fallbackRes.data;
        } catch (localErr) {
          // If the local server reached upstream and upstream returned a real API error (401/403/4xx), rethrow it!
          if (isAxiosLikeError(localErr) && localErr.response && localErr.response.status < 502) {
            throw localErr;
          }
          const proxyMsg =
            isAxiosLikeError(localErr) &&
            typeof (localErr.response?.data as { error?: string } | undefined)?.error === 'string'
              ? (localErr.response?.data as { error: string }).error
              : localErr instanceof Error
                ? localErr.message
                : String(localErr);
          const host = PROVIDER_HOSTS[provider];
          throw new Error(
            `Cannot reach ${host} (${proxyMsg}). Check your device internet connection or DNS.`
          );
        }
      }
    }

    // 2. Fallback to direct fetch when local server isn't present (e.g., iOS or Expo Go)
    if (typeof fetch !== 'function') {
      throw err;
    }
    const baseUrl = client.defaults?.baseURL || `https://${PROVIDER_HOSTS[provider]}`;
    const directUrl = buildUrlWithParams(baseUrl, path, params);
    try {
      const directRes = await fetchJson<T>(directUrl, method, baseHeaders, config.data, timeoutMs);
      return directRes.data;
    } catch (fetchErr) {
      if (isAxiosLikeError(fetchErr) && fetchErr.response) {
        throw fetchErr;
      }
      const detail = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
      throw new Error(`Cannot reach ${PROVIDER_HOSTS[provider]} (${directUrl}): ${detail}`);
    }
  }
}
