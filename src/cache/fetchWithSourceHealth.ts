/**
 * Central network wrapper. Every request to AniList, Kitsu, Jikan, MAL, AniSkip,
 * AnimeAPI and providers should go through here. It applies:
 * - a default timeout (per source, sourceConfig.ts; caller `timeout` wins),
 * - the circuit breaker (short-circuits with SourceUnavailableError while open),
 * - the per-source budget (token windows, concurrency, foreground priority),
 * - health reporting (success / failure incl. timeouts and connection errors / 429).
 */

import axios, { AxiosRequestConfig, AxiosResponse } from 'axios';
import { getSourceHealth, isSourceAvailable } from './source/sourceHealth';
import type { CacheSource } from './types';
import { recordCacheMetric } from './metrics';
import { DEFAULT_TIMEOUT_MS, getSourceNetConfig, type NetSource } from './source/sourceConfig';
import { getAmbientPriority } from './net/priorityContext';
import { runSourceRequest, type RequestPriority } from './net/sourceRequest';
import { HttpStatusError } from './net/netErrors';

export { SourceUnavailableError, isSourceUnavailableError } from './net/netErrors';
export { fetchConditional, fetched, notModified, isFetcherResult } from './net/conditional';
export type { FetcherResult, FetchedResult, NotModifiedResult, FetchHints } from './net/conditional';
export type { RequestPriority };

export type SourceHealthFetchOptions = {
  source: NetSource;
  /** @deprecated ignored; Retry-After is read from the response. */
  retryAfterMs?: number;
  priority?: RequestPriority;
  namespace?: string;
};

export type SourceRequestConfig = AxiosRequestConfig & {
  source?: NetSource;
  priority?: RequestPriority;
  namespace?: string;
};

/** Hostname for per-host request counting (baseline stats); undefined when not parseable. */
function hostOf(url: string, baseURL?: string): string | undefined {
  try {
    return new URL(url, baseURL).host || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Axios request with timeout, circuit breaker, budget and source health.
 * Without `source`, only the default timeout is applied.
 */
export async function fetchWithSourceHealth<T = unknown>(
  url: string,
  config: SourceRequestConfig = {}
): Promise<AxiosResponse<T>> {
  const { source, namespace, ...axiosConfig } = config;
  const priority = config.priority ?? getAmbientPriority();
  if (!source) {
    return axios.request<T>({ ...axiosConfig, url, timeout: axiosConfig.timeout ?? DEFAULT_TIMEOUT_MS });
  }
  const timeout = axiosConfig.timeout ?? getSourceNetConfig(source).timeoutMs;
  return runSourceRequest<AxiosResponse<T>>({ source, priority, namespace, host: hostOf(url, config.baseURL) }, () =>
    axios.request<T>({ ...axiosConfig, url, timeout })
  );
}

/**
 * POST JSON with source health. Convenience for GraphQL/JSON APIs.
 */
export async function postJsonWithSourceHealth<T = unknown>(
  url: string,
  body: unknown,
  config: Omit<AxiosRequestConfig, 'method' | 'url' | 'data'> & SourceHealthFetchOptions
): Promise<AxiosResponse<T>> {
  const { retryAfterMs: _ignored, ...rest } = config;
  return fetchWithSourceHealth<T>(url, {
    ...rest,
    method: 'POST',
    data: body,
    headers: { 'Content-Type': 'application/json', ...(rest.headers as Record<string, string> | undefined) },
  });
}

export interface FetchJsonResult<T> {
  status: number;
  data: T;
  headers: Headers;
}

/**
 * Lightweight `fetch()` variant with the same timeout / circuit / budget / health
 * handling. Non-2xx rejects with HttpStatusError (axios-like `response.status`);
 * timeouts reject with code 'ETIMEDOUT', network failures with 'ERR_NETWORK'.
 * 304 resolves (data undefined) so callers can send their own validators.
 */
export async function fetchJsonWithSourceHealth<T = unknown>(
  url: string,
  init: RequestInit & { source: NetSource; priority?: RequestPriority; timeoutMs?: number; namespace?: string }
): Promise<FetchJsonResult<T>> {
  const { source, timeoutMs, namespace, ...rest } = init;
  const priority = init.priority ?? getAmbientPriority();
  const timeout = timeoutMs ?? getSourceNetConfig(source).timeoutMs;
  return runSourceRequest<FetchJsonResult<T>>({ source, priority, namespace, host: hostOf(url) }, async () => {
    const controller = new AbortController();
    let timedOut = false;
    const onOuterAbort = () => controller.abort();
    rest.signal?.addEventListener?.('abort', onOuterAbort);
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeout);
    try {
      const res = await fetch(url, { ...rest, signal: controller.signal });
      if (res.status === 304) return { status: 304, data: undefined as T, headers: res.headers };
      const text = await res.text();
      let data: unknown = text;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          /* non-JSON body: keep text */
        }
      }
      if (!res.ok) throw new HttpStatusError(res.status, res.headers, data);
      return { status: res.status, data: data as T, headers: res.headers };
    } catch (err) {
      if (err instanceof HttpStatusError) throw err;
      if (timedOut) throw Object.assign(new Error(`timeout of ${timeout}ms exceeded`), { code: 'ETIMEDOUT' });
      if ((err as { name?: string })?.name === 'AbortError') {
        throw Object.assign(new Error('canceled'), { code: 'ERR_CANCELED', name: 'CanceledError' });
      }
      throw Object.assign(err instanceof Error ? err : new Error(String(err)), { code: 'ERR_NETWORK' });
    } finally {
      clearTimeout(timer);
      rest.signal?.removeEventListener?.('abort', onOuterAbort);
    }
  });
}

/**
 * @deprecated Being replaced by the query layer. Returns cached without fetching when
 * the source is rate-limited or its circuit is open; on fetch failure returns cached
 * if allowStaleOnError.
 */
export async function fetchWithStaleFallback<T>(
  getCached: () => Promise<T | null>,
  fetcher: () => Promise<T>,
  options: { source?: NetSource; allowStaleOnError?: boolean; namespace?: string }
): Promise<T> {
  const cached = await getCached();
  const source = options.source as CacheSource | undefined;
  if (options.source && cached != null) {
    if (getSourceHealth(options.source) === 'rate_limited') {
      recordCacheMetric('stale_served_while_rate_limited', { namespace: options.namespace, source });
      recordCacheMetric('request_avoided_source_health', { namespace: options.namespace, source });
      return cached;
    }
    if (!isSourceAvailable(options.source)) {
      recordCacheMetric('circuit_short_circuited', { namespace: options.namespace, source });
      recordCacheMetric('request_avoided_source_health', { namespace: options.namespace, source });
      return cached;
    }
  }
  try {
    return await fetcher();
  } catch (e) {
    if (cached != null && options.allowStaleOnError !== false) {
      recordCacheMetric('stale_served_on_error', { namespace: options.namespace, source });
      return cached;
    }
    throw e;
  }
}
