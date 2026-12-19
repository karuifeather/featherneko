/**
 * Decides whether a background revalidation may hit a source right now.
 * Defensive against health states added later (e.g. circuit 'open'): anything other than
 * 'healthy' / 'degraded' skips background work.
 */

import type { CacheSource } from '../types';
import type { CacheMetricEventName } from '../metrics/events';
import { getSourceHealth } from '../source/sourceHealth';

export type RevalidationBlock = null | {
  health: string;
  metric: CacheMetricEventName;
};

export function currentSourceHealth(source?: CacheSource): string {
  if (!source) return 'healthy';
  try {
    return String(getSourceHealth(source) ?? 'healthy');
  } catch {
    return 'healthy';
  }
}

/** Source may serve requests (foreground or background). */
export function isSourceUsable(source?: CacheSource): boolean {
  const h = currentSourceHealth(source);
  return h === 'healthy' || h === 'degraded';
}

/** null = background revalidation allowed; otherwise why it is skipped. */
export function backgroundRevalidationBlock(source?: CacheSource): RevalidationBlock {
  const h = currentSourceHealth(source);
  if (h === 'healthy' || h === 'degraded') return null;
  if (h === 'rate_limited') return { health: h, metric: 'background_revalidate_skipped_rate_limited' };
  if (h === 'open') return { health: h, metric: 'background_revalidate_skipped_circuit_open' };
  return { health: h, metric: 'background_revalidate_skipped_unhealthy' };
}
