/**
 * Network config per source: timeouts, request budgets, circuit breaker.
 *
 * IMPORTANT: the budget numbers below are CONSERVATIVE DEFAULTS, not provider truth.
 * Confirm each provider's current published limits before raising them. At runtime the
 * limiter adapts to `x-ratelimit-*` / `Retry-After` response headers where a provider
 * sends them (see sourceBudget.ts), so headers win over these defaults.
 */

import type { CacheSource } from '../types';

/**
 * Sources known to the network layer. 'aniskip' is not yet in CacheSource
 * (src/cache/types.ts); until it is, it is added here locally.
 */
export type NetSource = CacheSource;

export interface SourceNetConfig {
  /** Default request timeout (ms) when the caller does not pass `timeout`. */
  timeoutMs: number;
  /** Max requests started per rolling 60 s window (conservative default). */
  perMinute: number;
  /** Max requests started per rolling 1 s window (optional). */
  perSecond?: number;
  /** Max concurrent in-flight requests (ceiling for additive increase). */
  maxConcurrent: number;
  /**
   * When header-reported `x-ratelimit-remaining` is at or below this, background
   * requests are deferred (shouldDeferBackground) so foreground keeps the budget.
   */
  lowRemainingThreshold: number;
  /** Return the `Expires` response header as an expiresAt hint (Jikan: server caches 24 h). */
  expiresHint?: boolean;
  /**
   * Circuit breaker enabled (default true). Off for 'provider': it spans many unrelated
   * hosts, so one dead provider must not short-circuit the healthy ones.
   */
  circuitBreaker?: boolean;
}

export const DEFAULT_TIMEOUT_MS = 8000;

export const DEFAULT_SOURCE_NET_CONFIG: SourceNetConfig = {
  timeoutMs: DEFAULT_TIMEOUT_MS,
  perMinute: 120,
  maxConcurrent: 4,
  lowRemainingThreshold: 5,
  circuitBreaker: true,
};

/**
 * Per-source overrides. All values conservative; confirm provider docs before changing.
 * - jikan: docs say 3/s and 60/min (may additionally be limited by MAL itself).
 * - anilist: observed `x-ratelimit-limit: 30` on a single unauthenticated call; start at
 *   30/min until headers say otherwise (the limiter adopts the header limit at runtime).
 * - kitsu, mal, aniskip: no published numbers verified; capped at 120/min.
 *   (AniSkip was observed sending `x-ratelimit-limit: 120`, reset 60.)
 */
export const SOURCE_NET_CONFIG: Partial<Record<NetSource, Partial<SourceNetConfig>>> = {
  anilist: { perMinute: 30, maxConcurrent: 3, lowRemainingThreshold: 5 },
  jikan: { perMinute: 60, perSecond: 3, maxConcurrent: 2, lowRemainingThreshold: 5, expiresHint: true },
  kitsu: { perMinute: 120, maxConcurrent: 4 },
  mal: { perMinute: 120, maxConcurrent: 3 },
  aniskip: { perMinute: 120, maxConcurrent: 3 },
  // Scraped HTML pages (filler guide), one series at a time and cached for weeks: keep it gentle.
  animefillerlist: { perMinute: 10, maxConcurrent: 1, timeoutMs: 20000 },
  provider: { perMinute: 120, maxConcurrent: 4, circuitBreaker: false },
};

export function getSourceNetConfig(source: NetSource): SourceNetConfig {
  return { ...DEFAULT_SOURCE_NET_CONFIG, ...(SOURCE_NET_CONFIG[source] ?? {}) };
}

/** Circuit breaker config (see plan section 8). */
export const CIRCUIT_CONFIG = {
  /** Consecutive timeouts / connection errors / 5xx before the circuit opens. */
  failureThreshold: 2,
  /** First open window; doubles on each re-open, reset on success. */
  baseBackoffMs: 60 * 1000,
  maxBackoffMs: 30 * 60 * 1000,
  /** A half-open probe older than this is considered lost and another may start. */
  probeStaleMs: 30 * 1000,
  /** AsyncStorage key for the persisted open state. */
  persistKey: 'featherneko:cache:source_circuit:v1',
};

/** AIMD tuning for concurrency after 429s. */
export const AIMD_CONFIG = {
  /** On 429: concurrency = max(1, floor(concurrency * decreaseFactor)). */
  decreaseFactor: 0.5,
  /** Consecutive successes needed before concurrency += 1. */
  successesPerIncrease: 10,
};

/** Fallback wait when a 429 carries no usable Retry-After / reset (unchanged from before). */
export const DEFAULT_RATE_LIMIT_BACKOFF_MS = 5 * 60 * 1000;
