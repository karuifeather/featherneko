/**
 * Header parsing and error classification shared by the network layer.
 */

/** Read a header from axios (plain object / AxiosHeaders) or fetch `Headers`. Case-insensitive. */
export function readHeader(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  const h = headers as { get?: (n: string) => unknown } & Record<string, unknown>;
  const lower = name.toLowerCase();
  if (typeof h.get === 'function') {
    try {
      const v = h.get(lower) ?? h.get(name);
      if (v != null && v !== false) return String(v);
    } catch {
      /* fall through */
    }
  }
  for (const key of Object.keys(h)) {
    if (key.toLowerCase() === lower) {
      const v = h[key];
      if (v == null) return undefined;
      return Array.isArray(v) ? String(v[0]) : String(v);
    }
  }
  return undefined;
}

/**
 * Parse Retry-After: delta seconds or an HTTP-date. Returns ms to wait, or undefined.
 */
export function parseRetryAfterMs(value: string | number | undefined, now = Date.now()): number | undefined {
  if (value == null || value === '') return undefined;
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value * 1000 : undefined;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.round(parseFloat(trimmed) * 1000);
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - now);
}

/**
 * Parse `x-ratelimit-reset` into an absolute epoch ms. Providers send either epoch
 * seconds (AniList) or a delta in seconds (AniSkip sends 60).
 */
export function parseRateLimitResetAt(value: string | undefined, now = Date.now()): number | undefined {
  if (value == null || value === '') return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return undefined;
  if (n > 1e12) return n; // already epoch ms
  if (n > 1e9) return n * 1000; // epoch seconds
  return now + n * 1000; // delta seconds
}

export interface RateLimitHeaders {
  limit?: number;
  remaining?: number;
  resetAt?: number;
  retryAfterMs?: number;
}

export function parseRateLimitHeaders(headers: unknown, now = Date.now()): RateLimitHeaders {
  const num = (v: string | undefined) => {
    if (v == null || v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };
  return {
    limit: num(readHeader(headers, 'x-ratelimit-limit')),
    remaining: num(readHeader(headers, 'x-ratelimit-remaining')),
    resetAt: parseRateLimitResetAt(readHeader(headers, 'x-ratelimit-reset'), now),
    retryAfterMs: parseRetryAfterMs(readHeader(headers, 'retry-after'), now),
  };
}

export type NetErrorKind =
  | 'timeout'
  | 'connection'
  | 'server' // 5xx
  | 'rate_limited' // 429
  | 'client' // other 4xx
  | 'canceled'
  | 'short_circuit'
  | 'unknown';

export interface ClassifiedNetError {
  kind: NetErrorKind;
  status?: number;
  headers?: unknown;
}

const TIMEOUT_CODES = new Set(['ECONNABORTED', 'ETIMEDOUT', 'ESOCKETTIMEDOUT']);
const CONNECTION_CODES = new Set([
  'ERR_NETWORK',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
]);

/** Error thrown when the network layer refuses to send a request (circuit open / budget). */
export class SourceUnavailableError extends Error {
  readonly code: 'ESOURCEOPEN' | 'ESOURCEDEFERRED';
  readonly source: string;
  readonly retryAt?: number;
  constructor(source: string, code: 'ESOURCEOPEN' | 'ESOURCEDEFERRED', retryAt?: number) {
    super(
      code === 'ESOURCEOPEN'
        ? `Source ${source} unavailable (circuit open)`
        : `Source ${source} background request deferred (low budget)`
    );
    this.name = 'SourceUnavailableError';
    this.code = code;
    this.source = source;
    this.retryAt = retryAt;
  }
}

export function isSourceUnavailableError(err: unknown): err is SourceUnavailableError {
  return (
    err instanceof SourceUnavailableError ||
    (!!err &&
      typeof err === 'object' &&
      ((err as { code?: string }).code === 'ESOURCEOPEN' ||
        (err as { code?: string }).code === 'ESOURCEDEFERRED'))
  );
}

/** Error raised by fetchJsonWithSourceHealth for non-2xx responses (axios-like shape). */
export class HttpStatusError extends Error {
  readonly response: { status: number; headers: unknown; data?: unknown };
  constructor(status: number, headers: unknown, data?: unknown) {
    super(`Request failed with status code ${status}`);
    this.name = 'HttpStatusError';
    this.response = { status, headers, data };
  }
}

export function classifyNetError(err: unknown): ClassifiedNetError {
  if (!err || typeof err !== 'object') return { kind: 'unknown' };
  if (isSourceUnavailableError(err)) return { kind: 'short_circuit' };
  const e = err as {
    code?: string;
    name?: string;
    message?: string;
    response?: { status?: number; headers?: unknown };
  };
  const status = e.response?.status;
  const headers = e.response?.headers;
  if (e.code === 'ERR_CANCELED' || e.name === 'CanceledError') return { kind: 'canceled' };
  if (typeof status === 'number') {
    if (status === 429) return { kind: 'rate_limited', status, headers };
    if (status === 408) return { kind: 'timeout', status, headers };
    if (status >= 500) return { kind: 'server', status, headers };
    if (status >= 400) return { kind: 'client', status, headers };
  }
  if (e.code && TIMEOUT_CODES.has(e.code)) return { kind: 'timeout' };
  if (e.code && CONNECTION_CODES.has(e.code)) return { kind: 'connection' };
  if (e.name === 'AbortError') return { kind: 'canceled' };
  if (typeof e.message === 'string') {
    if (/timeout/i.test(e.message)) return { kind: 'timeout' };
    if (/network (request failed|error)/i.test(e.message)) return { kind: 'connection' };
  }
  return { kind: 'unknown' };
}

/** Timeouts, connection errors and 5xx count toward opening the circuit. */
export function isCircuitFailure(kind: NetErrorKind): boolean {
  return kind === 'timeout' || kind === 'connection' || kind === 'server';
}
