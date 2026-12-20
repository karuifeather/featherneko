import { useEffect, useRef, useState } from 'react';
import { subscribeSourceHealth } from '@/cache/source/sourceHealth';
import { isProviderHostSource, type NetSource } from '@/cache/source/sourceConfig';
import {
  defaultSourceLabel,
  describeProviderFailure,
  readSourceHealth,
  sourceHealthKey,
  type SourceHealthSummary,
} from '@/cache/source/sourceHealthView';
import {
  directProviderName,
  directProviderNameForHost,
  directProviderSource,
} from '@/utils/direct/providerHosts';
import type { DirectProviderId } from '@/utils/direct/types';

/** How often to re-read while something is not ok (open -> half-open, cooldowns are time-based). */
export const SOURCE_HEALTH_TICK_MS = 10_000;

/** Provider hosts show the provider's name when the host is a known provider's main host. */
export function sourceHealthLabel(source: NetSource): string {
  if (isProviderHostSource(source)) {
    const host = source.slice('provider:'.length);
    return directProviderNameForHost(host) ?? host;
  }
  return defaultSourceLabel(source);
}

/**
 * Only the main hosts of known direct providers are listed: CDN / embed hosts are noise, and
 * vault adapters share the direct HTTP client, so their hosts must never appear outside the vault.
 */
function isListedSource(source: NetSource): boolean {
  return !isProviderHostSource(source) || directProviderNameForHost(source.slice('provider:'.length)) != null;
}

export function readLabeledSourceHealth(now = Date.now()): SourceHealthSummary {
  const summary = readSourceHealth(now, sourceHealthLabel);
  const rows = summary.rows.filter((r) => isListedSource(r.source));
  return rows.length === summary.rows.length ? summary : { ...summary, rows };
}

/**
 * "Tried AniNeko and AniZone. Currently down: AniZone." for a failed playback: joins each provider
 * with its host's circuit state. Null when the list is empty.
 */
export function describeTriedProviders(
  ids: DirectProviderId[],
  summary: SourceHealthSummary = readLabeledSourceHealth()
): string | null {
  const statusBySource = new Map(summary.rows.map((r) => [r.source, r.status]));
  return describeProviderFailure(
    ids.map((id) => {
      const source = directProviderSource(id);
      return { name: directProviderName(id), status: source ? statusBySource.get(source) : undefined };
    })
  );
}

/**
 * Live source health (ok / degraded / down per source, plus the AniList fallback state) from the
 * in-memory circuit breaker. Re-renders only when something visible changes. No network calls.
 */
export function useSourceHealth(): SourceHealthSummary {
  const [summary, setSummary] = useState<SourceHealthSummary>(() => readLabeledSourceHealth());
  const keyRef = useRef(sourceHealthKey(summary));
  const refreshRef = useRef(() => {
    const next = readLabeledSourceHealth();
    const key = sourceHealthKey(next);
    if (key === keyRef.current) return;
    keyRef.current = key;
    setSummary(next);
  });

  useEffect(() => {
    const refresh = refreshRef.current;
    refresh();
    return subscribeSourceHealth(refresh);
  }, []);

  const anyNotOk = summary.rows.some((r) => r.status !== 'ok');
  useEffect(() => {
    if (!anyNotOk) return;
    const t = setInterval(refreshRef.current, SOURCE_HEALTH_TICK_MS);
    return () => clearInterval(t);
  }, [anyNotOk]);

  return summary;
}
