/**
 * Conditional requests (ETag / Last-Modified revalidation).
 *
 * Results use the fetcher contract from src/cache/query/types.ts (`fetched` /
 * `notModified`, branded). The network layer adds an optional `hints` field on fetched
 * results (e.g. Jikan `Expires` -> hints.expiresAt) so the core can floor the soft TTL.
 */

import axios, { type AxiosRequestConfig, type AxiosResponse } from 'axios';
import type { CacheSource, Validator } from '../types';
import { recordCacheMetric } from '../metrics';
import {
  fetched as baseFetched,
  notModified,
  isFetchedResult,
  isNotModifiedResult,
  type FetchedResult as BaseFetchedResult,
  type NotModifiedResult,
} from '../query/types';
import { getSourceNetConfig, DEFAULT_TIMEOUT_MS, type NetSource } from '../source/sourceConfig';
import { readHeader } from './netErrors';
import { runSourceRequest, type RequestPriority } from './sourceRequest';

export type { Validator, NotModifiedResult };
export { notModified, isFetchedResult, isNotModifiedResult };

export interface FetchHints {
  /** Absolute epoch ms from the response `Expires` header (Jikan); use to floor soft TTL. */
  expiresAt?: number;
}

export type FetchedResult<T> = BaseFetchedResult<T> & { hints?: FetchHints };

export type FetcherResult<T> = FetchedResult<T> | NotModifiedResult;

/** `fetched(data, validator)` from query/types plus optional hints. */
export function fetched<T>(data: T, validator?: Validator, hints?: FetchHints): FetchedResult<T> {
  const r = baseFetched(data, validator) as FetchedResult<T>;
  if (hints && hints.expiresAt != null) r.hints = hints;
  return r;
}

export function isFetcherResult(v: unknown): v is FetcherResult<unknown> {
  return isFetchedResult(v) || isNotModifiedResult(v);
}

export function validatorFromHeaders(headers: unknown): Validator | undefined {
  const etag = readHeader(headers, 'etag');
  const lastModified = readHeader(headers, 'last-modified');
  if (!etag && !lastModified) return undefined;
  const v: Validator = {};
  if (etag) v.etag = etag;
  if (lastModified) v.lastModified = lastModified;
  return v;
}

export function parseExpiresHeader(headers: unknown, now = Date.now()): number | undefined {
  const raw = readHeader(headers, 'expires');
  if (!raw) return undefined;
  const t = Date.parse(raw);
  return Number.isNaN(t) || t <= now ? undefined : t;
}

export type ConditionalRequestConfig = AxiosRequestConfig & {
  source: NetSource;
  priority?: RequestPriority;
  namespace?: string;
};

/**
 * GET with If-None-Match / If-Modified-Since from `prev.validator`. Resolves with
 * notModified(validator) on 304 and fetched(data, validator, hints) on 2xx.
 */
export async function fetchConditional<T>(
  url: string,
  config: ConditionalRequestConfig,
  prev?: { validator?: Validator } | null
): Promise<FetcherResult<T>> {
  const { source, priority, namespace, ...axiosConfig } = config;
  const cfg = getSourceNetConfig(source);
  const pv = prev?.validator;
  const condHeaders: Record<string, string> = {};
  if (pv?.etag) condHeaders['If-None-Match'] = pv.etag;
  if (pv?.lastModified) condHeaders['If-Modified-Since'] = pv.lastModified;
  const conditional = Object.keys(condHeaders).length > 0;

  const res = await runSourceRequest<AxiosResponse<T>>({ source, priority, namespace }, () => {
    if (conditional) recordCacheMetric('conditional_request_sent', { source: source as CacheSource, namespace });
    return axios.request<T>({
      method: 'GET',
      ...axiosConfig,
      url,
      timeout: axiosConfig.timeout ?? cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      headers: { ...(axiosConfig.headers as Record<string, string> | undefined), ...condHeaders },
      validateStatus: (s) => (s >= 200 && s < 300) || s === 304,
    });
  });

  const respValidator = validatorFromHeaders(res.headers);
  if (res.status === 304) {
    recordCacheMetric('conditional_not_modified', { source: source as CacheSource, namespace });
    const nm = notModified(respValidator ? { ...pv, ...respValidator } : pv) as ReturnType<typeof notModified> & {
      hints?: FetchHints;
    };
    // A 304 carries the fresh `Expires` too; keep the hint so the soft TTL is not reset to the floor.
    if (cfg.expiresHint) {
      const exp = parseExpiresHeader(res.headers);
      if (exp != null) nm.hints = { expiresAt: exp };
    }
    return nm;
  }
  const hints: FetchHints | undefined = cfg.expiresHint
    ? { expiresAt: parseExpiresHeader(res.headers) }
    : undefined;
  return fetched(res.data, respValidator, hints);
}
