/**
 * Direct-provider health tracking: which providers actually PLAYED recently vs. failed.
 * Pure ordering/recording helpers + a small AsyncStorage persistence layer (TTL-pruned).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

export interface ProviderHealthRecord {
  lastSuccessAt?: number;
  lastFailureAt?: number;
  successes: number;
  failures: number;
}
export type ProviderHealthMap = Record<string, ProviderHealthRecord>;

export const FAILURE_TTL_MS = 6 * 60 * 60 * 1000;
export const SUCCESS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Providers observed to resolve but not decode; demoted until they prove themselves. */
export const KNOWN_FAILING_PROVIDERS: readonly string[] = ['reanime', 'anineko'];
/** Max automatic playback attempts (streams + providers) before showing an error. */
export const MAX_PLAYBACK_ATTEMPTS = 4;

/** 0 = proven recently, 1 = neutral, 2 = demoted (recent failures / known failing). */
export type ProviderTier = 0 | 1 | 2;

export function getProviderTier(
  id: string,
  health: ProviderHealthMap,
  now: number = Date.now()
): ProviderTier {
  const rec = health[id];
  const recentSuccess = !!rec?.lastSuccessAt && now - rec.lastSuccessAt < SUCCESS_TTL_MS;
  const recentFailure = !!rec?.lastFailureAt && now - rec.lastFailureAt < FAILURE_TTL_MS;
  if (recentSuccess && (!recentFailure || (rec!.lastSuccessAt ?? 0) >= (rec!.lastFailureAt ?? 0))) {
    return 0;
  }
  if (recentFailure) return 2;
  if (KNOWN_FAILING_PROVIDERS.includes(id)) return 2;
  return 1;
}

/** Stable order: proven (most recent success first), neutral, demoted. */
export function orderProviders<T extends string>(
  ids: readonly T[],
  health: ProviderHealthMap,
  now: number = Date.now()
): T[] {
  return ids
    .map((id, index) => ({ id, index, tier: getProviderTier(id, health, now) }))
    .sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.tier === 0) {
        const d = (health[b.id]?.lastSuccessAt ?? 0) - (health[a.id]?.lastSuccessAt ?? 0);
        if (d !== 0) return d;
      }
      return a.index - b.index;
    })
    .map((x) => x.id);
}

export function recordProviderResult(
  health: ProviderHealthMap,
  id: string,
  ok: boolean,
  now: number = Date.now()
): ProviderHealthMap {
  const prev = health[id] ?? { successes: 0, failures: 0 };
  const next: ProviderHealthRecord = ok
    ? { ...prev, successes: prev.successes + 1, failures: 0, lastSuccessAt: now }
    : { ...prev, failures: prev.failures + 1, lastFailureAt: now };
  return { ...health, [id]: next };
}

export function pruneHealth(health: ProviderHealthMap, now: number = Date.now()): ProviderHealthMap {
  const out: ProviderHealthMap = {};
  for (const [id, rec] of Object.entries(health)) {
    const s = rec.lastSuccessAt && now - rec.lastSuccessAt < SUCCESS_TTL_MS;
    const f = rec.lastFailureAt && now - rec.lastFailureAt < FAILURE_TTL_MS;
    if (s || f) out[id] = rec;
  }
  return out;
}

const STORAGE_KEY = 'featherneko_provider_health_v1';
let memory: ProviderHealthMap | null = null;
let loading: Promise<ProviderHealthMap> | null = null;

export async function loadProviderHealth(): Promise<ProviderHealthMap> {
  if (memory) return memory;
  if (!loading) {
    loading = (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        const m =
          parsed && typeof parsed === 'object' ? pruneHealth(parsed as ProviderHealthMap) : {};
        // Do not clobber results recorded while loading.
        memory = memory ?? m;
      } catch {
        memory = memory ?? {};
      }
      return memory;
    })();
  }
  return loading;
}

/** Record a playback success/failure for a direct provider and persist (fire-and-forget). */
export async function recordProviderPlayback(id: string, ok: boolean): Promise<void> {
  const current = await loadProviderHealth();
  memory = recordProviderResult(current, id, ok);
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(memory)).catch(() => {});
}

export function resetProviderHealthForTests(): void {
  memory = null;
  loading = null;
}
