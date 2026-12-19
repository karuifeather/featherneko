/**
 * Provider-agnostic resolver: hedged, ordered failover over any VaultProvider list with per-call
 * timeouts and a circuit breaker. Knows nothing about concrete providers. Pure (no RN imports).
 */
import { vaultBreaker, type VaultBreaker } from './breaker';
import {
  VaultNoSourceError,
  type AttemptStatus,
  type VaultAttempt,
  type VaultProvider,
  type VaultProviderOutcome,
  type VaultResolveRequest,
  type VaultResolveResult,
  type VaultSource,
  type VaultSubtitle,
} from './types';

export const DEFAULT_PROVIDER_TIMEOUT_MS = 20_000;
export const DEFAULT_HEDGE_MS = 6_000;
const MAX_PER_TITLE_TRIES = 3;

export interface VaultResolveOptions {
  providers: VaultProvider[];
  /** Priority order of provider ids; unknown/missing ids are appended in registry order. */
  order?: string[];
  /** Provider ids the user turned off. */
  disabled?: string[];
  /** User picked one provider manually: only it is tried (breaker bypassed). */
  preferred?: string | null;
  /** Providers that already failed to play this session. */
  exclude?: string[];
  /** Ignore open circuits (manual retry). */
  force?: boolean;
  timeoutMs?: number;
  hedgeMs?: number;
  breaker?: VaultBreaker;
  now?: () => number;
  onProgress?: (p: { done: number; total: number }) => void;
  signal?: AbortSignal;
}

export function orderProviders(providers: VaultProvider[], order: string[] = []): VaultProvider[] {
  const rank = new Map(order.map((id, i) => [id, i]));
  return providers
    .map((p, i) => ({ p, i }))
    .sort((a, b) => (rank.get(a.p.id) ?? 1e6 + a.i) - (rank.get(b.p.id) ?? 1e6 + b.i))
    .map((x) => x.p);
}

function qualityHeight(label: string): number {
  const m = /(\d{3,4})\s*p(?![a-z])/i.exec(label);
  return m ? Number(m[1]) : 0;
}

/** Stable: requested audio first, then higher resolution first. */
export function rankSources(sources: VaultSource[], audio: 'sub' | 'dub' = 'sub'): VaultSource[] {
  return sources
    .map((s, i) => ({ s, i }))
    .sort(
      (a, b) =>
        Number(b.s.audio === audio) - Number(a.s.audio === audio) ||
        qualityHeight(b.s.label) - qualityHeight(a.s.label) ||
        a.i - b.i
    )
    .map((x) => x.s);
}

class TimeoutError extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => {
      onTimeout();
      reject(new TimeoutError('timeout'));
    }, ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

async function callProvider(
  provider: VaultProvider,
  req: VaultResolveRequest,
  timeoutMs: number,
  outerSignal?: AbortSignal
): Promise<VaultProviderOutcome> {
  const ac = new AbortController();
  const onAbort = () => ac.abort();
  outerSignal?.addEventListener('abort', onAbort);
  try {
    const run = async (): Promise<VaultProviderOutcome> => {
      if (provider.titleMode === 'per-title' && req.titles.length > 0) {
        let last: VaultProviderOutcome = { status: 'empty' };
        for (const title of req.titles.slice(0, MAX_PER_TITLE_TRIES)) {
          const out = await provider.resolve({ ...req, titles: [title] }, { signal: ac.signal });
          if (out.status === 'unsupported') return out;
          if (out.status === 'ok' && out.sources.length) return out;
          last = out;
        }
        return last;
      }
      return provider.resolve(req, { signal: ac.signal });
    };
    return await withTimeout(run(), timeoutMs, () => ac.abort());
  } finally {
    outerSignal?.removeEventListener('abort', onAbort);
  }
}

export async function resolveVaultEpisode(
  req: VaultResolveRequest,
  opts: VaultResolveOptions
): Promise<VaultResolveResult> {
  const breaker = opts.breaker ?? vaultBreaker;
  const now = opts.now ?? Date.now;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS;
  const hedgeMs = opts.hedgeMs ?? DEFAULT_HEDGE_MS;
  const attempts: VaultAttempt[] = [];

  let candidates = orderProviders(opts.providers, opts.order);
  if (opts.preferred) {
    candidates = candidates.filter((p) => p.id === opts.preferred);
  } else {
    candidates = candidates.filter((p) => !opts.disabled?.includes(p.id));
  }
  candidates = candidates.filter((p) => !opts.exclude?.includes(p.id));

  const bypass = opts.force || !!opts.preferred;
  const queue: VaultProvider[] = [];
  for (const p of candidates) {
    if (!bypass && breaker.isOpen(p.id)) attempts.push({ providerId: p.id, status: 'skipped-open', ms: 0 });
    else queue.push(p);
  }
  if (!queue.length) throw new VaultNoSourceError(attempts);

  const total = queue.length;
  const ac = new AbortController();
  const abortAll = () => ac.abort();
  opts.signal?.addEventListener('abort', abortAll);

  return new Promise<VaultResolveResult>((resolve, reject) => {
    let settled = false;
    let inFlight = 0;
    let done = 0;
    let hedge: ReturnType<typeof setTimeout> | null = null;

    const finish = () => {
      settled = true;
      if (hedge) clearTimeout(hedge);
      hedge = null;
      opts.signal?.removeEventListener('abort', abortAll);
    };

    if (opts.signal?.aborted) {
      reject(new VaultNoSourceError(attempts, 'aborted'));
      return;
    }
    opts.signal?.addEventListener('abort', () => {
      if (settled) return;
      finish();
      reject(new VaultNoSourceError(attempts, 'aborted'));
    });

    const launchNext = () => {
      if (hedge) clearTimeout(hedge);
      hedge = null;
      const provider = queue.shift();
      if (!provider || settled) return;
      inFlight += 1;
      if (queue.length) hedge = setTimeout(launchNext, hedgeMs);
      const t0 = now();
      let status: AttemptStatus = 'error';
      let outcome: VaultProviderOutcome | null = null;
      callProvider(provider, req, timeoutMs, ac.signal)
        .then((o) => {
          outcome = o;
          status = o.status === 'ok' && !o.sources.length ? 'empty' : o.status;
        })
        .catch((e) => {
          status = e instanceof TimeoutError ? 'timeout' : ac.signal.aborted ? 'aborted' : 'error';
        })
        .then(() => {
          inFlight -= 1;
          done += 1;
          if (settled) status = status === 'ok' ? 'aborted' : status;
          attempts.push({ providerId: provider.id, status, ms: now() - t0 });
          if (status === 'ok') breaker.recordSuccess(provider.id);
          else if (status === 'error' || status === 'timeout') breaker.recordFailure(provider.id);
          opts.onProgress?.({ done, total });
          if (settled) return;
          const o = outcome as VaultProviderOutcome | null;
          if (status === 'ok' && o && o.status === 'ok') {
            finish();
            ac.abort();
            resolve({
              providerId: provider.id,
              providerName: provider.name,
              sources: rankSources(o.sources, req.audio ?? 'sub'),
              subtitles: withSubtitleReferer(o.subtitles ?? [], o.sources),
              attempts,
            });
            return;
          }
          if (queue.length) launchNext();
          else if (inFlight === 0) {
            finish();
            reject(new VaultNoSourceError(attempts));
          }
        });
    };
    launchNext();
  });
}

/**
 * Subtitle hosts normally share the stream's hotlink protection. A subtitle with no headers of its
 * own falls back to the Referer of the first source that has one, rather than being fetched bare.
 */
export function withSubtitleReferer(
  subtitles: VaultSubtitle[],
  sources: VaultSource[]
): VaultSubtitle[] {
  let referer: string | undefined;
  for (const src of sources) {
    const h = src.headers;
    if (!h) continue;
    const key = Object.keys(h).find((k) => k.toLowerCase() === 'referer');
    if (key && h[key]) {
      referer = h[key];
      break;
    }
  }
  if (!referer) return subtitles;
  return subtitles.map((sub) => (sub.headers ? sub : { ...sub, headers: { Referer: referer } }));
}
