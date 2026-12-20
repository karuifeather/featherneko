/**
 * Source health tracking: failures, 429 cooldown, and a circuit breaker.
 *
 * Circuit breaker (plan section 8): after CIRCUIT_CONFIG.failureThreshold consecutive
 * timeouts / connection errors / 5xx, the circuit opens for that source with a backoff
 * that doubles on each re-open (1 min, 2, 4 ... capped at 30 min) and resets on success.
 * When the window passes the circuit is half-open: exactly one probe request may go
 * through; success closes the circuit, another circuit failure re-opens it with doubled
 * backoff. All state is computed lazily from Date.now() (no timers).
 *
 * The open state is persisted to AsyncStorage (write on open/close) so a restart does
 * not re-pay the timeouts. Call hydrateSourceHealth() once on startup; the fetch wrapper
 * also awaits it (bounded) before the first request.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SourceHealth } from '../types';
import { CIRCUIT_CONFIG, getSourceNetConfig, type NetSource } from './sourceConfig';
import { classifyNetError, isCircuitFailure, type NetErrorKind } from '../net/netErrors';
import { getBudgetSnapshot, type SourceBudgetSnapshot } from './sourceBudget';

export type CircuitState = 'closed' | 'open' | 'half_open';

/** Kept as an alias; SourceHealth in src/cache/types.ts now includes 'open'. */
export type NetSourceHealth = SourceHealth;

interface SourceState {
  failures: number;
  consecutiveCircuitFailures: number;
  lastFailure: number;
  lastSuccess: number;
  rateLimitedUntil: number;
  /** True once opened, until a success/close. half_open is derived from time. */
  circuitOpen: boolean;
  openUntil: number;
  /** Backoff used for the current/last open window. 0 = never opened since last close. */
  backoffMs: number;
  probeStartedAt: number;
}

const states = new Map<NetSource, SourceState>();

// ---------------------------------------------------------------------------
// Change notifications (for useSourceHealth). Only health-visible changes notify; time-based
// transitions (open -> half-open, cooldown expiry) are picked up by the hook's own tick.
// ---------------------------------------------------------------------------

type HealthListener = () => void;
const listeners = new Set<HealthListener>();
let healthVersion = 0;

function notifyHealthChange(): void {
  healthVersion++;
  for (const l of [...listeners]) {
    try {
      l();
    } catch {
      /* a listener must not break request bookkeeping */
    }
  }
}

/** Subscribe to source health changes. Returns the unsubscribe function. */
export function subscribeSourceHealth(listener: HealthListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Bumped on every notified change (cheap equality check for subscribers). */
export function getSourceHealthVersion(): number {
  return healthVersion;
}

/** Every source that has been seen this session (incl. `provider:<host>` entries). */
export function listKnownSources(): NetSource[] {
  return [...states.keys()];
}

const WINDOW_MS = 60 * 1000;
const FAIL_THRESHOLD = 3;

function getState(source: NetSource): SourceState {
  let s = states.get(source);
  if (!s) {
    s = {
      failures: 0,
      consecutiveCircuitFailures: 0,
      lastFailure: 0,
      lastSuccess: 0,
      rateLimitedUntil: 0,
      circuitOpen: false,
      openUntil: 0,
      backoffMs: 0,
      probeStartedAt: 0,
    };
    states.set(source, s);
  }
  return s;
}

function circuitStateOf(s: SourceState, now: number): CircuitState {
  if (!s.circuitOpen) return 'closed';
  return now < s.openUntil ? 'open' : 'half_open';
}

export function getCircuitState(source: NetSource): CircuitState {
  return circuitStateOf(getState(source), Date.now());
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

type PersistedCircuits = Record<string, { openUntil: number; backoffMs: number }>;

function persistCircuits(): void {
  const out: PersistedCircuits = {};
  const now = Date.now();
  for (const [source, s] of states) {
    if (s.circuitOpen && s.openUntil > now) out[source] = { openUntil: s.openUntil, backoffMs: s.backoffMs };
  }
  try {
    const p =
      Object.keys(out).length === 0
        ? AsyncStorage.removeItem(CIRCUIT_CONFIG.persistKey)
        : AsyncStorage.setItem(CIRCUIT_CONFIG.persistKey, JSON.stringify(out));
    Promise.resolve(p).catch(() => {});
  } catch {
    /* persistence is best effort */
  }
}

let hydratePromise: Promise<void> | null = null;

/** Load persisted open circuits (best effort, once). Expired entries are dropped. */
export function hydrateSourceHealth(): Promise<void> {
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(CIRCUIT_CONFIG.persistKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as PersistedCircuits;
      const now = Date.now();
      for (const [source, v] of Object.entries(parsed ?? {})) {
        if (!v || typeof v.openUntil !== 'number') continue;
        // Drop expired or implausible (clock change) entries.
        if (v.openUntil <= now || v.openUntil - now > CIRCUIT_CONFIG.maxBackoffMs) continue;
        const s = getState(source as NetSource);
        if (s.lastSuccess > 0) continue; // already succeeded this session
        s.circuitOpen = true;
        s.openUntil = Math.max(s.openUntil, v.openUntil);
        s.backoffMs = Math.min(
          Math.max(v.backoffMs || CIRCUIT_CONFIG.baseBackoffMs, CIRCUIT_CONFIG.baseBackoffMs),
          CIRCUIT_CONFIG.maxBackoffMs
        );
      }
      if (Object.keys(parsed ?? {}).length) notifyHealthChange();
    } catch {
      /* tolerate storage failure */
    }
  })();
  return hydratePromise;
}

/** Await hydration, but never longer than `maxWaitMs`. */
export async function ensureSourceHealthHydrated(maxWaitMs = 300): Promise<void> {
  let t: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    hydrateSourceHealth(),
    new Promise<void>((resolve) => {
      t = setTimeout(resolve, maxWaitMs);
    }),
  ]);
  if (t) clearTimeout(t);
}

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

function openCircuit(s: SourceState, now: number): void {
  const next = s.backoffMs > 0 ? s.backoffMs * 2 : CIRCUIT_CONFIG.baseBackoffMs;
  s.backoffMs = Math.min(next, CIRCUIT_CONFIG.maxBackoffMs);
  s.circuitOpen = true;
  s.openUntil = now + s.backoffMs;
  s.probeStartedAt = 0;
  s.consecutiveCircuitFailures = 0;
}

function closeCircuit(s: SourceState): boolean {
  const wasOpen = s.circuitOpen;
  s.circuitOpen = false;
  s.openUntil = 0;
  s.backoffMs = 0;
  s.probeStartedAt = 0;
  s.consecutiveCircuitFailures = 0;
  return wasOpen;
}

export function markSuccess(source: NetSource): void {
  const s = getState(source);
  const changed = s.failures > 0 || s.circuitOpen || s.lastSuccess === 0;
  s.failures = 0;
  s.lastSuccess = Date.now();
  if (closeCircuit(s)) persistCircuits();
  if (changed) notifyHealthChange();
}

/**
 * Record a failure. Pass the error (or an explicit kind) so timeouts / connection
 * errors / 5xx count toward the circuit; plain failures only affect 'degraded'.
 * Cancellations are ignored. Returns true if this call opened the circuit.
 */
export function markFailure(source: NetSource, error?: unknown, kindOverride?: NetErrorKind): boolean {
  const kind = kindOverride ?? (error !== undefined ? classifyNetError(error).kind : 'unknown');
  if (kind === 'canceled' || kind === 'short_circuit') return false;
  const s = getState(source);
  const now = Date.now();
  s.failures++;
  s.lastFailure = now;
  const state = circuitStateOf(s, now);
  try {
    return applyFailure(source, s, kind, state, now);
  } finally {
    notifyHealthChange();
  }
}

function applyFailure(source: NetSource, s: SourceState, kind: NetErrorKind, state: CircuitState, now: number): boolean {
  if (!isCircuitFailure(kind) || getSourceNetConfig(source).circuitBreaker === false) {
    // The server answered (e.g. 404): if this was the half-open probe, it is reachable.
    if (state === 'half_open' && s.probeStartedAt > 0) {
      closeCircuit(s);
      persistCircuits();
    }
    return false;
  }

  if (state === 'half_open') {
    openCircuit(s, now);
    persistCircuits();
    return true;
  }
  if (state === 'open') return false; // a request that started before opening
  s.consecutiveCircuitFailures++;
  if (s.consecutiveCircuitFailures >= CIRCUIT_CONFIG.failureThreshold) {
    openCircuit(s, now);
    persistCircuits();
    return true;
  }
  return false;
}

export function markRateLimited(source: NetSource, retryAfterMs?: number): void {
  const s = getState(source);
  const ms = retryAfterMs != null && Number.isFinite(retryAfterMs) && retryAfterMs >= 0 ? retryAfterMs : 5 * 60 * 1000;
  s.rateLimitedUntil = Date.now() + ms;
  // The server is reachable: a half-open probe answered with 429 closes the circuit.
  if (s.circuitOpen && circuitStateOf(s, Date.now()) === 'half_open' && closeCircuit(s)) persistCircuits();
  notifyHealthChange();
}

/**
 * True if a request to `source` may be sent now (circuit closed, or half-open with no
 * probe in flight). Does not consume the probe; see tryAcquireSource.
 */
export function isSourceAvailable(source: NetSource): boolean {
  const s = getState(source);
  const now = Date.now();
  const state = circuitStateOf(s, now);
  if (state === 'closed') return true;
  if (state === 'open') return false;
  return s.probeStartedAt === 0 || now - s.probeStartedAt > CIRCUIT_CONFIG.probeStaleMs;
}

/**
 * Called by the fetch wrapper before sending. Returns false to short-circuit.
 * In half-open state, the first caller becomes the single probe.
 */
export function tryAcquireSource(source: NetSource): boolean {
  if (!isSourceAvailable(source)) return false;
  const s = getState(source);
  if (circuitStateOf(s, Date.now()) === 'half_open') s.probeStartedAt = Date.now();
  return true;
}

/** Release a half-open probe that ended without a health verdict (e.g. canceled). */
export function releaseProbe(source: NetSource): void {
  const s = getState(source);
  s.probeStartedAt = 0;
}

export function getSourceHealth(source: NetSource): SourceHealth {
  const s = getState(source);
  const now = Date.now();
  if (circuitStateOf(s, now) === 'open') return 'open';
  if (now < s.rateLimitedUntil) return 'rate_limited';
  if (s.circuitOpen) return 'degraded'; // half-open
  if (s.failures >= FAIL_THRESHOLD && now - s.lastFailure < WINDOW_MS) return 'degraded';
  return 'healthy';
}

export interface SourceSnapshot {
  source: NetSource;
  health: NetSourceHealth;
  circuit: CircuitState;
  failures: number;
  consecutiveCircuitFailures: number;
  openUntil: number;
  backoffMs: number;
  rateLimitedUntil: number;
  lastSuccess: number;
  lastFailure: number;
  budget: SourceBudgetSnapshot;
}

/** Snapshot for the insights UI. */
export function getSourceSnapshot(source: NetSource): SourceSnapshot {
  const s = getState(source);
  return {
    source,
    health: getSourceHealth(source),
    circuit: circuitStateOf(s, Date.now()),
    failures: s.failures,
    consecutiveCircuitFailures: s.consecutiveCircuitFailures,
    openUntil: s.openUntil,
    backoffMs: s.backoffMs,
    rateLimitedUntil: s.rateLimitedUntil,
    lastSuccess: s.lastSuccess,
    lastFailure: s.lastFailure,
    budget: getBudgetSnapshot(source),
  };
}

/** Test helper: clear all in-memory health state and hydration memo. */
export function resetSourceHealth(): void {
  states.clear();
  hydratePromise = null;
  notifyHealthChange();
}
