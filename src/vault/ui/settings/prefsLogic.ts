/** Pure helpers for the playback settings screen (no RN imports). */
import type { VaultPlaybackPrefs } from '@/state/vaultSlice';

/** Full effective order: saved order (known ids only, de-duplicated) then unlisted ids in registry order. */
export function effectiveOrder(registryIds: string[], saved: string[] = []): string[] {
  const known = new Set(registryIds);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of saved) {
    if (known.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  for (const id of registryIds) if (!seen.has(id)) out.push(id);
  return out;
}

/** Move one id by `delta` positions (clamped). Returns the full new order. */
export function moveProvider(order: string[], id: string, delta: number): string[] {
  const from = order.indexOf(id);
  if (from < 0) return order;
  const to = Math.max(0, Math.min(order.length - 1, from + delta));
  if (to === from) return order;
  const next = order.slice();
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

export function toggleProvider(disabled: string[], id: string, enabled: boolean): string[] {
  const rest = disabled.filter((d) => d !== id);
  return enabled ? rest : [...rest, id];
}

export function isEnabled(prefs: Pick<VaultPlaybackPrefs, 'disabledProviders'>, id: string): boolean {
  return !prefs.disabledProviders.includes(id);
}

export type HealthView = { state: 'healthy' } | { state: 'cooling'; seconds: number };

export function healthView(isOpen: boolean, leftMs: number): HealthView {
  return isOpen && leftMs > 0 ? { state: 'cooling', seconds: Math.ceil(leftMs / 1000) } : { state: 'healthy' };
}

export function formatCooldown(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s ? `${m}m ${s}s` : `${m}m`;
}
