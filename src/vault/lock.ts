/**
 * Vault lock. In-memory unlocked flag (never persisted: every cold start is locked), idle timer,
 * device auth (biometric / device credential via expo-local-authentication) with an in-app PIN
 * fallback (salted+iterated SHA-256, in expo-secure-store, with attempt throttling).
 */
import { constantTimeEqual, hashPin, randomHex, type RandomBytes } from './crypto';
import { VAULT_LOCK_PROMPT } from './label';

export const DEFAULT_IDLE_MS = 2 * 60 * 1000;
export const PIN_STORE_KEY = 'vault.pin.v1';
export const MIN_PIN_LENGTH = 4;
export const MAX_FREE_ATTEMPTS = 5;

export interface LockDeps {
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (h: unknown) => void;
  rand: RandomBytes;
  store: {
    get: (k: string) => Promise<string | null>;
    set: (k: string, v: string) => Promise<void>;
    del: (k: string) => Promise<void>;
  };
  auth: {
    available: () => Promise<boolean>;
    authenticate: (prompt: string) => Promise<boolean>;
  };
  idleMs?: number;
  /** Test hook to keep PIN hashing cheap. */
  pinIterations?: number;
}

interface PinRecord {
  salt: string;
  hash: string;
  fails: number;
  lockedUntil: number;
}

/** Seconds to wait after `fails` consecutive wrong PINs (0 for the first free attempts). */
export function throttleSeconds(fails: number): number {
  if (fails < MAX_FREE_ATTEMPTS) return 0;
  return Math.min(30 * 2 ** (fails - MAX_FREE_ATTEMPTS), 3600);
}

export type PinResult = 'ok' | 'wrong' | 'throttled' | 'no-pin';

export function createVaultLock(deps: LockDeps) {
  const idleMs = deps.idleMs ?? DEFAULT_IDLE_MS;
  let unlocked = false;
  let timer: unknown = null;
  const listeners = new Set<() => void>();

  const emit = () => listeners.forEach((l) => l());
  const clear = () => {
    if (timer != null) deps.clearTimer(timer);
    timer = null;
  };
  const arm = () => {
    clear();
    timer = deps.setTimer(() => lock(), idleMs);
  };

  function lock() {
    clear();
    if (!unlocked) return;
    unlocked = false;
    emit();
  }
  function markUnlocked() {
    unlocked = true;
    arm();
    emit();
  }
  async function readPin(): Promise<PinRecord | null> {
    const raw = await deps.store.get(PIN_STORE_KEY);
    if (!raw) return null;
    try {
      const r = JSON.parse(raw) as PinRecord;
      return r && typeof r.hash === 'string' && typeof r.salt === 'string' ? r : null;
    } catch {
      return null;
    }
  }

  return {
    isUnlocked: () => unlocked,
    subscribe(l: () => void) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    lock,
    /** Call on user interaction while unlocked to postpone the idle re-lock. */
    touch() {
      if (unlocked) arm();
    },
    hasPin: async () => (await readPin()) != null,
    deviceAuthAvailable: () => deps.auth.available(),

    async setPin(pin: string): Promise<boolean> {
      if (!/^\d+$/.test(pin) || pin.length < MIN_PIN_LENGTH) return false;
      const salt = randomHex(16, deps.rand);
      const rec: PinRecord = { salt, hash: hashPin(pin, salt, deps.pinIterations), fails: 0, lockedUntil: 0 };
      await deps.store.set(PIN_STORE_KEY, JSON.stringify(rec));
      return true;
    },
    async clearPin() {
      await deps.store.del(PIN_STORE_KEY);
    },
    /** Milliseconds until PIN entry is allowed again (0 = allowed). */
    async pinLockoutMs(): Promise<number> {
      const r = await readPin();
      return r ? Math.max(0, r.lockedUntil - deps.now()) : 0;
    },
    async unlockWithPin(pin: string): Promise<PinResult> {
      const r = await readPin();
      if (!r) return 'no-pin';
      if (r.lockedUntil > deps.now()) return 'throttled';
      if (constantTimeEqual(hashPin(pin, r.salt, deps.pinIterations), r.hash)) {
        await deps.store.set(PIN_STORE_KEY, JSON.stringify({ ...r, fails: 0, lockedUntil: 0 }));
        markUnlocked();
        return 'ok';
      }
      const fails = r.fails + 1;
      const lockedUntil = deps.now() + throttleSeconds(fails) * 1000;
      await deps.store.set(PIN_STORE_KEY, JSON.stringify({ ...r, fails, lockedUntil }));
      return 'wrong';
    },
    async unlockWithDevice(): Promise<boolean> {
      if (!(await deps.auth.available())) return false;
      const ok = await deps.auth.authenticate(VAULT_LOCK_PROMPT);
      if (ok) markUnlocked();
      return ok;
    },
    /** Disable path: forget the PIN and lock. */
    async reset() {
      await deps.store.del(PIN_STORE_KEY);
      lock();
    },
  };
}
