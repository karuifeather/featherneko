/**
 * Health-ranked, stop-at-first-success (hedged) direct provider selection with EMA latency stats
 * (ported from aryaniiil/anime-api src/providers/_race.py).
 */

import { Platform } from 'react-native';
import {
  DEFAULT_DIRECT_PROVIDERS,
  DIRECT_PROVIDER_CATALOG,
  getDirectProvider,
} from '@/utils/direct/providers';
import {
  clearServedFlag,
  invalidateShowMatchAfterPlaybackFailure,
  invalidateShowMatchOnce,
} from '@/utils/direct/showMatchCache';
import { classifyNetError } from '@/cache/net/netErrors';
import { loadProviderHealth, orderProviders } from '@/utils/providerHealth';
import type {
  DirectContext,
  DirectProviderId,
  DirectProviderModule,
  DirectProviderStats,
  DirectRaceResult,
  DirectStream,
  DirectSubtitle,
} from '@/utils/direct/types';

const WATCH_TIMEOUT_MS = 35000;
const WATCH_CACHE_TTL_MS = 45 * 1000;

const latencyMap = new Map<DirectProviderId, number>();
const failureMap = new Map<DirectProviderId, number>();
const watchCache = new Map<string, { expiresAt: number; streams: DirectStream[] }>();

export function clearDirectWatchCache(): void {
  watchCache.clear();
}

/**
 * A stream from `providerId` failed to play for this show: forget its short-lived watch results and
 * (guarded) its persisted show match, so the next attempt re-resolves instead of replaying it.
 * Returns true if the show match was dropped.
 */
export async function forgetDirectShowMatch(providerId: DirectProviderId, anilistId: number): Promise<boolean> {
  const prefix = `${providerId}:${anilistId}:`;
  for (const k of [...watchCache.keys()]) if (k.startsWith(prefix)) watchCache.delete(k);
  return invalidateShowMatchAfterPlaybackFailure(`np:${providerId}:${anilistId}`);
}

export function clearDirectProviderStats(): void {
  latencyMap.clear();
  failureMap.clear();
}

export function recordDirectLatency(name: DirectProviderId, seconds: number, ok: boolean): void {
  if (ok) {
    const prev = latencyMap.get(name);
    const next = prev == null ? seconds : Number((0.7 * prev + 0.3 * seconds).toFixed(3));
    latencyMap.set(name, next);
    failureMap.set(name, 0);
  } else {
    failureMap.set(name, (failureMap.get(name) ?? 0) + 1);
  }
}

export function getDefaultDirectProvider(): DirectProviderId {
  if (!latencyMap.size) return DIRECT_PROVIDER_CATALOG[0].id;
  const sorted = [...latencyMap.entries()].sort((a, b) => a[1] - b[1]);
  return sorted[0][0];
}

export function getDirectProviderStats(): Record<DirectProviderId, DirectProviderStats> {
  const out = {} as Record<DirectProviderId, DirectProviderStats>;
  for (const meta of DIRECT_PROVIDER_CATALOG) {
    out[meta.id] = {
      avgSeconds: latencyMap.get(meta.id) ?? null,
      failures: failureMap.get(meta.id) ?? 0,
    };
  }
  return out;
}

export function isPlayableDirectStream(stream: DirectStream): boolean {
  if (stream.type === 'hls' || stream.type === 'mp4') return true;
  if (stream.type === 'dash') return Platform.OS === 'android';
  return false;
}

export function mergeSubtitles(streams: DirectStream[]): DirectSubtitle[] {
  const seen = new Set<string>();
  const out: DirectSubtitle[] = [];
  for (const s of streams) {
    for (const sub of s.subtitles ?? []) {
      // Same path on another host is a mirror of the same file (e.g. CDN fallbacks).
      const key = sub.url.replace(/^https?:\/\/[^/]+/i, '') || sub.url;
      if (sub.url && !seen.has(key)) {
        seen.add(key);
        // Subtitle CDNs usually share the stream's hotlink protection, so a subtitle without its
        // own headers falls back to the stream's Referer instead of being fetched bare (403/404).
        out.push(
          !sub.headers && s.referer
            ? { ...sub, headers: { Referer: s.referer } }
            : sub
        );
      }
    }
  }
  return out;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise
      .then((val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      });
  });
}

/** Open circuit, connection error or 5xx: an outage, not evidence of a stale show match. */
export function isTransportFailure(err: unknown): boolean {
  const kind = classifyNetError(err).kind;
  return kind === 'short_circuit' || kind === 'connection' || kind === 'server';
}

async function watchOne(
  mod: DirectProviderModule,
  anilistId: number,
  episode: number,
  audio: 'sub' | 'dub' | 'all',
  ctx: DirectContext
): Promise<{ name: DirectProviderId; streams: DirectStream[] | null; seconds: number; ok: boolean }> {
  const key = `${mod.id}:${anilistId}:${episode}:${audio}`;
  const hit = watchCache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return { name: mod.id, streams: hit.streams, seconds: 0, ok: true };
  }

  const t0 = Date.now();
  try {
    const showKey = `np:${mod.id}:${anilistId}`;
    const attempt = async () => {
      clearServedFlag(showKey);
      const raw = await withTimeout(mod.watch(anilistId, audio, episode, ctx), WATCH_TIMEOUT_MS, mod.id);
      return (raw ?? []).filter(isPlayableDirectStream);
    };
    let playable: DirectStream[];
    try {
      playable = await attempt();
      if (!playable.length && (await invalidateShowMatchOnce(showKey))) playable = await attempt();
    } catch (err) {
      // The host is down / short-circuited: the slug is not the problem, keep it.
      if (isTransportFailure(err)) throw err;
      // Optimistic reuse: a persisted slug that fails is dropped and re-resolved once.
      if (!(await invalidateShowMatchOnce(showKey))) throw err;
      playable = await attempt();
    }
    const dt = Number(((Date.now() - t0) / 1000).toFixed(3));
    if (playable.length > 0) {
      watchCache.set(key, { expiresAt: Date.now() + WATCH_CACHE_TTL_MS, streams: playable });
      return { name: mod.id, streams: playable, seconds: dt, ok: true };
    }
    return { name: mod.id, streams: null, seconds: dt, ok: false };
  } catch {
    const dt = Number(((Date.now() - t0) / 1000).toFixed(3));
    return { name: mod.id, streams: null, seconds: dt, ok: false };
  }
}

/** No provider returned a playable stream. `tried` lists the providers attempted in this race. */
export class DirectRaceError extends Error {
  readonly tried: DirectProviderId[];
  constructor(message: string, tried: DirectProviderId[]) {
    super(message);
    this.name = 'DirectRaceError';
    this.tried = tried;
  }
}

/** Providers a failed direct race attempted (empty for other errors). */
export function triedProvidersOf(err: unknown): DirectProviderId[] {
  return err instanceof DirectRaceError ? err.tried : [];
}

export interface RaceDirectWatchOptions {
  context: DirectContext;
  episode: number;
  audio?: 'sub' | 'dub' | 'all';
  enabledProviders?: DirectProviderId[];
  preferredProvider?: DirectProviderId | 'auto' | null;
  /** Providers already tried (and failed to play) this session; skipped entirely. */
  excludeProviders?: DirectProviderId[];
  /** Called as each provider finishes resolving (for "2/10 sources" UI). */
  onProgress?: (progress: { done: number; total: number }) => void;
}

/**
 * Providers are tried in health-ranked order (proven first, demoted last). The next provider is
 * started only when the previous one fails, or (hedge) after this delay with no result yet, so a
 * normal play costs one or two provider hits instead of fanning out to all of them.
 */
export const HEDGE_DELAY_MS = 6000;
/** @deprecated Kept for compatibility; demoted providers are simply ranked last now. */
export const DEMOTED_START_DELAY_MS = HEDGE_DELAY_MS;

export async function raceDirectWatch(options: RaceDirectWatchOptions): Promise<DirectRaceResult> {
  const audio = options.audio ?? 'sub';
  const anilistId = options.context.media.id;
  const enabled = options.enabledProviders?.length
    ? options.enabledProviders
    : DEFAULT_DIRECT_PROVIDERS;

  let mods = enabled
    .map((id) => getDirectProvider(id))
    .filter((m): m is DirectProviderModule => m !== null)
    .filter((m) => !options.excludeProviders?.includes(m.id));

  if (!mods.length) {
    throw new DirectRaceError(
      options.excludeProviders?.length
        ? 'No more sources to try for this episode.'
        : 'No direct streaming providers enabled.',
      []
    );
  }

  const timings: Record<string, { seconds: number; ok: boolean }> = {};
  const preferred =
    options.preferredProvider && options.preferredProvider !== 'auto'
      ? options.preferredProvider
      : undefined;

  if (preferred) {
    const pick = mods.find((m) => m.id === preferred);
    if (pick) {
      const res = await watchOne(pick, anilistId, options.episode, audio, options.context);
      timings[res.name] = { seconds: res.seconds, ok: res.ok };
      recordDirectLatency(res.name, res.seconds, res.ok);
      if (res.ok && res.streams) {
        return {
          provider: res.name,
          defaultProvider: getDefaultDirectProvider(),
          requestedProvider: preferred,
          streams: res.streams,
          subtitles: mergeSubtitles(res.streams),
          timings,
        };
      }
      mods = mods.filter((m) => m.id !== preferred);
    }
  }

  if (!mods.length) {
    throw new DirectRaceError(
      `Preferred provider "${preferred}" failed and no fallback providers remain.`,
      Object.keys(timings) as DirectProviderId[]
    );
  }

  // Rank by recorded playback health: proven first, known-failing last.
  const health = await loadProviderHealth();
  const ordered = orderProviders(
    mods.map((m) => m.id),
    health
  );
  mods = ordered.map((id) => mods.find((m) => m.id === id)!);
  const total = mods.length;
  const queue = [...mods];

  // Ordered, stop-at-first-success: resolves as soon as one provider returns playable streams.
  return new Promise<DirectRaceResult>((resolve, reject) => {
    let settled = false;
    let inFlight = 0;
    let done = 0;
    let hedgeTimer: ReturnType<typeof setTimeout> | null = null;

    const clearHedge = () => {
      if (hedgeTimer) clearTimeout(hedgeTimer);
      hedgeTimer = null;
    };

    const launchNext = () => {
      clearHedge();
      const mod = queue.shift();
      if (!mod || settled) return;
      inFlight += 1;
      if (queue.length) hedgeTimer = setTimeout(launchNext, HEDGE_DELAY_MS);
      watchOne(mod, anilistId, options.episode, audio, options.context).then((res) => {
        inFlight -= 1;
        timings[res.name] = { seconds: res.seconds, ok: res.ok };
        recordDirectLatency(res.name, res.seconds, res.ok);
        done += 1;
        options.onProgress?.({ done, total });

        if (!settled && res.ok && res.streams) {
          settled = true;
          clearHedge();
          queue.length = 0;
          resolve({
            provider: res.name,
            defaultProvider: getDefaultDirectProvider(),
            requestedProvider: preferred,
            streams: res.streams,
            subtitles: mergeSubtitles(res.streams),
            timings,
          });
          return;
        }
        if (settled) return;
        if (queue.length) {
          // Failure: bring in the next-ranked provider right away.
          launchNext();
        } else if (inFlight === 0) {
          settled = true;
          reject(
            new DirectRaceError(
              `No direct providers returned a playable ${audio} stream for episode ${options.episode}.`,
              Object.keys(timings) as DirectProviderId[]
            )
          );
        }
      });
    };

    launchNext();
  });
}
