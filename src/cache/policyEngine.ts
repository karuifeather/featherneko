/**
 * Policy engine: resolves effective cache policy by namespace and context,
 * and computes entry expiry (context immutability, data-driven expiry, jitter, backoff).
 */

import type {
  CacheContext,
  CachePolicy,
  DataExpiry,
  ExpiryFrom,
  ResolvedCachePolicy,
} from './types';
import { POLICIES } from './policies';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const DEFAULT_MAX_TTL_MULTIPLIER = 8;
const JITTER_FRACTION = 0.1;

let jitterEnabled = true;

/** Tests: disable +-10% jitter for deterministic expiry. */
export function setTtlJitterEnabled(enabled: boolean): void {
  jitterEnabled = enabled;
}

/** Apply +-10% jitter so entries written together do not all revalidate together. */
export function jitterMs(ms: number): number {
  if (!jitterEnabled || !Number.isFinite(ms) || ms <= 0) return ms;
  const f = 1 + (Math.random() * 2 - 1) * JITTER_FRACTION;
  return Math.round(ms * f);
}

function isFinishedContext(context?: CacheContext | null): boolean {
  if (!context) return false;
  if (context.isCompletedSeries != null) return context.isCompletedSeries;
  return context.animeStatus === 'FINISHED' || context.animeStatus === 'CANCELLED';
}

function isAiringContext(context?: CacheContext | null): boolean {
  if (!context) return false;
  if (context.isAiringSeries != null) return context.isAiringSeries;
  return context.animeStatus === 'RELEASING' || context.animeStatus === 'HIATUS';
}

export function resolvePolicy(
  namespace: string,
  context?: CacheContext | null
): ResolvedCachePolicy {
  const base = POLICIES[namespace];
  const policy: CachePolicy = base ?? {
    namespace,
    storageTier: 'persistent',
    memoryEnabled: true,
    softTtlMs: HOUR,
    hardTtlMs: DAY,
    revalidationMode: 'background',
    allowStaleOnError: true,
    priority: 'normal',
  };

  const isFinished = isFinishedContext(context);
  const isAiring = !isFinished && isAiringContext(context);
  // A frontier page only exists for a non-finished series; callers often omit isAiringSeries.
  const isFrontier = !isFinished && (context?.isFrontierPage ?? false);

  let effectiveSoft = policy.softTtlMs ?? HOUR;
  let effectiveHard = policy.hardTtlMs ?? DAY;

  if (isFinished) {
    if (policy.softTtlFinishedMs != null) effectiveSoft = policy.softTtlFinishedMs;
    if (policy.hardTtlFinishedMs != null) effectiveHard = policy.hardTtlFinishedMs;
  } else if (isFrontier && (policy.softTtlFrontierMs != null || policy.hardTtlFrontierMs != null)) {
    if (policy.softTtlFrontierMs != null) effectiveSoft = policy.softTtlFrontierMs;
    if (policy.hardTtlFrontierMs != null) effectiveHard = policy.hardTtlFrontierMs;
  } else if (isAiring) {
    if (policy.softTtlAiringMs != null) effectiveSoft = policy.softTtlAiringMs;
    if (policy.hardTtlAiringMs != null) effectiveHard = policy.hardTtlAiringMs;
  }
  if (effectiveHard < effectiveSoft) effectiveHard = effectiveSoft;

  let effectiveImmutable = false;
  if (context?.immutable != null) {
    effectiveImmutable = context.immutable;
  } else if (policy.immutable) {
    effectiveImmutable = true;
  } else if (policy.immutableWhenFinished && isFinished && !isFrontier) {
    effectiveImmutable = true;
  } else if (policy.immutableWhenStable && context?.isStableSegment) {
    effectiveImmutable = true;
  }

  const effectiveNegative = policy.negativeCacheTtlMs ?? DAY;

  return {
    ...policy,
    effectiveSoftTtlMs: effectiveSoft,
    effectiveHardTtlMs: effectiveHard,
    effectiveNegativeTtlMs: effectiveNegative,
    effectiveImmutable,
  };
}

export interface ComputeExpiryOptions<T = unknown> {
  expiryFrom?: ExpiryFrom<T>;
  jitter?: boolean;
  ttlMultiplier?: number;
}

/**
 * Compute soft/hard expiry and immutability for an entry written at `nowMs`.
 * Order: per-call expiryFrom > policy.expiryFrom > context TTLs (* ttlMultiplier, jittered).
 */
export function computeEntryExpiry<T>(
  policy: ResolvedCachePolicy,
  context: CacheContext | null | undefined,
  data: T,
  nowMs: number,
  opts: ComputeExpiryOptions<T> = {}
): { softExpiresAt: number; hardExpiresAt: number; immutable: boolean } {
  const useJitter = opts.jitter !== false;
  const cap = policy.maxTtlMultiplier ?? DEFAULT_MAX_TTL_MULTIPLIER;
  const mult = Math.min(Math.max(opts.ttlMultiplier ?? 1, 1), cap);

  const softTtl = policy.effectiveSoftTtlMs * mult;
  const hardTtl = policy.effectiveHardTtlMs;
  let soft = nowMs + (useJitter ? jitterMs(softTtl) : softTtl);
  let hard = nowMs + (useJitter ? jitterMs(hardTtl) : hardTtl);
  let immutable = policy.effectiveImmutable;

  let derived: DataExpiry | null | undefined = null;
  const fn = (opts.expiryFrom ?? policy.expiryFrom) as ExpiryFrom<T> | undefined;
  if (fn && data != null) {
    try {
      derived = fn(data, context, nowMs);
    } catch {
      derived = null;
    }
  }
  if (derived) {
    // Data-derived times are exact (not jittered); the multiplier stretches only the TTL path.
    if (derived.softExpiresAt != null && Number.isFinite(derived.softExpiresAt)) {
      soft = Math.max(derived.softExpiresAt, nowMs);
    }
    if (derived.hardExpiresAt != null && Number.isFinite(derived.hardExpiresAt)) {
      hard = Math.max(derived.hardExpiresAt, nowMs);
    }
    if (derived.immutable != null) immutable = derived.immutable;
  }

  // Hard expiry bounds everything (backoff and data-driven soft never outlive it).
  if (soft > hard) soft = hard;
  return { softExpiresAt: soft, hardExpiresAt: hard, immutable };
}
