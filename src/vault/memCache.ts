/**
 * In-memory only cache for vault responses (never persisted, so nothing lands outside the
 * encrypted store). Keys are always prefixed `vault:`. Cleared when the vault screens unmount
 * (lock / disable). Concurrent identical requests share one promise.
 */
const store = new Map<string, { at: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();
const MAX_ENTRIES = 200;

export const DEFAULT_TTL_MS = 5 * 60 * 1000;

export function vaultKey(...parts: (string | number)[]): string {
  return `vault:${parts.join(':')}`;
}

export function peekVaultCache<T>(key: string, ttlMs = DEFAULT_TTL_MS, now = Date.now()): T | undefined {
  const e = store.get(key);
  if (!e || now - e.at > ttlMs) return undefined;
  return e.value as T;
}

export async function vaultCached<T>(key: string, fn: () => Promise<T>, ttlMs = DEFAULT_TTL_MS): Promise<T> {
  if (!key.startsWith('vault:')) throw new Error('vault cache keys must start with "vault:"');
  const hit = peekVaultCache<T>(key, ttlMs);
  if (hit !== undefined) return hit;
  const pending = inflight.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const p = fn()
    .then((v) => {
      store.set(key, { at: Date.now(), value: v });
      if (store.size > MAX_ENTRIES) store.delete(store.keys().next().value as string);
      return v;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export function invalidateVaultKey(key: string): void {
  store.delete(key);
}

export function clearVaultCache(): void {
  store.clear();
  inflight.clear();
}
