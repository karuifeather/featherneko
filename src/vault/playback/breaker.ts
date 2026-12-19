/** Per-provider circuit breaker with cooldown. Memory only (never persisted). */

export interface BreakerOptions {
  now?: () => number;
  /** Consecutive failures before the circuit opens. */
  threshold?: number;
  baseCooldownMs?: number;
  maxCooldownMs?: number;
}

interface Entry {
  failures: number;
  /** Number of consecutive times the circuit opened; scales the cooldown. */
  trips: number;
  openUntil: number;
}

export interface VaultBreaker {
  /** True while the provider is cooling down (a probe is allowed again once the cooldown elapses). */
  isOpen(id: string): boolean;
  recordFailure(id: string): void;
  recordSuccess(id: string): void;
  /** Seconds left in the cooldown (0 when closed). */
  cooldownLeftMs(id: string): number;
  reset(id?: string): void;
}

export function createBreaker(opts: BreakerOptions = {}): VaultBreaker {
  const now = opts.now ?? Date.now;
  const threshold = opts.threshold ?? 3;
  const base = opts.baseCooldownMs ?? 60_000;
  const max = opts.maxCooldownMs ?? 15 * 60_000;
  const map = new Map<string, Entry>();
  const get = (id: string): Entry => {
    let e = map.get(id);
    if (!e) {
      e = { failures: 0, trips: 0, openUntil: 0 };
      map.set(id, e);
    }
    return e;
  };
  return {
    isOpen: (id) => get(id).openUntil > now(),
    cooldownLeftMs: (id) => Math.max(0, get(id).openUntil - now()),
    recordFailure(id) {
      const e = get(id);
      e.failures += 1;
      // After a cooldown elapses the next failure (the half-open probe) re-opens immediately.
      if (e.failures >= threshold) {
        e.trips += 1;
        e.openUntil = now() + Math.min(max, base * 2 ** (e.trips - 1));
        e.failures = threshold - 1;
      }
    },
    recordSuccess(id) {
      map.set(id, { failures: 0, trips: 0, openUntil: 0 });
    },
    reset(id) {
      if (id) map.delete(id);
      else map.clear();
    },
  };
}

/** Shared process-wide breaker used by the screens. */
export const vaultBreaker: VaultBreaker = createBreaker();
