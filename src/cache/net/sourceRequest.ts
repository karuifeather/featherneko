/**
 * Core of the central network wrapper: circuit check, budget scheduling, health and
 * budget reporting around any request executor (axios or fetch).
 */

import type { CacheSource } from '../types';
import { recordCacheMetric } from '../metrics';
import { type NetSource, DEFAULT_RATE_LIMIT_BACKOFF_MS } from '../source/sourceConfig';
import {
  ensureSourceHealthHydrated,
  getCircuitState,
  isSourceAvailable,
  markFailure,
  markRateLimited,
  markSuccess,
  releaseProbe,
  tryAcquireSource,
} from '../source/sourceHealth';
import {
  applyRateLimitHeaders,
  recordBudgetRateLimited,
  recordBudgetSuccess,
  scheduleSourceRequest,
  shouldDeferBackground,
  type RequestPriority,
} from '../source/sourceBudget';
import { classifyNetError, parseRateLimitHeaders, SourceUnavailableError } from './netErrors';

export type { RequestPriority };

export interface SourceRequestOptions {
  source: NetSource;
  priority?: RequestPriority;
  /** Metric namespace, optional. */
  namespace?: string;
  /** Hostname, when the caller knows it (per-host request counting; always counted per source). */
  host?: string;
}

/** recordCacheMetric payload types CacheSource; 'aniskip' is cast until the union is extended. */
function metric(name: Parameters<typeof recordCacheMetric>[0], source: NetSource, namespace?: string) {
  recordCacheMetric(name, { source: source as CacheSource, namespace });
}

/**
 * Run `exec` for `source` under the circuit breaker and budget. `exec` must resolve with
 * the response (exposing `headers`) or reject with an axios-like error.
 */
export async function runSourceRequest<R extends { headers?: unknown }>(
  opts: SourceRequestOptions,
  exec: () => Promise<R>
): Promise<R> {
  const { source, priority = 'foreground', namespace, host } = opts;
  await ensureSourceHealthHydrated();

  if (!isSourceAvailable(source)) {
    metric('circuit_short_circuited', source, namespace);
    throw new SourceUnavailableError(source, 'ESOURCEOPEN');
  }

  if (priority === 'background' && shouldDeferBackground(source)) {
    metric('budget_deferred', source, namespace);
    throw new SourceUnavailableError(source, 'ESOURCEDEFERRED');
  }

  return scheduleSourceRequest(
    source,
    async () => {
      // Checked at dispatch time so queued requests also see a circuit that opened meanwhile.
      if (!tryAcquireSource(source)) {
        metric('circuit_short_circuited', source, namespace);
        throw new SourceUnavailableError(source, 'ESOURCEOPEN');
      }
      // Phase 0 baseline: every real dispatched request, per source (and host when known).
      recordCacheMetric('network_request_sent', { source: source as CacheSource, namespace, host });
      try {
        const res = await exec();
        applyRateLimitHeaders(source, res?.headers);
        recordBudgetSuccess(source);
        markSuccess(source);
        metric('source_success', source, namespace);
        return res;
      } catch (err) {
        const c = classifyNetError(err);
        if (c.headers) applyRateLimitHeaders(source, c.headers);
        switch (c.kind) {
          case 'canceled':
            releaseProbe(source);
            break;
          case 'rate_limited': {
            const rl = parseRateLimitHeaders(c.headers);
            const retryMs =
              rl.retryAfterMs ??
              (rl.resetAt != null ? Math.max(0, rl.resetAt - Date.now()) : undefined) ??
              DEFAULT_RATE_LIMIT_BACKOFF_MS;
            recordBudgetRateLimited(source, retryMs);
            markRateLimited(source, retryMs);
            metric('source_rate_limited', source, namespace);
            break;
          }
          default: {
            if (c.kind === 'timeout') metric('source_timeout', source, namespace);
            metric('source_failure', source, namespace);
            const opened = markFailure(source, err, c.kind);
            if (opened) metric('circuit_opened', source, namespace);
            break;
          }
        }
        throw err;
      }
    },
    priority
  );
}

export { getCircuitState };
