/**
 * Non-hook streaming setup shared by the player (useEpisodeStream) and offline downloads:
 * engine selection, adapter key and the configured streaming API instance.
 */
import type { DebridProviderId } from '@/utils/debrid/types';
import type { DirectProviderId } from '@/utils/direct/types';
import type { TorrentSearchPrefs } from '@/utils/torrent/types';
import { createStreamingApi, type IStreamingApi, type StreamingAdapterKey } from '@/utils/streamingApi';

export type ActiveEngine = 'torrent' | 'debrid' | 'direct' | 'kuhi';

export interface EngineSelectionInput {
  streamingMode?: string | null;
  effectiveDebridToken?: string | null;
  hasUserKuhiUrl?: boolean;
}

/** Engine picked from the user's settings (Auto prefers Debrid, then a custom Kuhi URL, then Direct). */
export function resolveActiveEngine(
  { streamingMode, effectiveDebridToken, hasUserKuhiUrl }: EngineSelectionInput,
  override?: ActiveEngine | null
): ActiveEngine {
  if (override) return override;
  if (streamingMode === 'torrent') return 'torrent';
  if (streamingMode === 'debrid') return 'debrid';
  if (streamingMode === 'direct') return 'direct';
  if (streamingMode === 'kuhi') return 'kuhi';
  if (effectiveDebridToken) return 'debrid';
  if (hasUserKuhiUrl) return 'kuhi';
  return 'direct';
}

export function adapterKeyForEngine(engine: ActiveEngine, debridProvider: DebridProviderId): StreamingAdapterKey {
  if (engine === 'torrent') return 'torrent';
  if (engine === 'debrid') return debridProvider;
  if (engine === 'kuhi') return 'kuhi';
  return 'direct';
}

export interface BuildStreamingApiInput {
  engine: ActiveEngine;
  debridProvider: DebridProviderId;
  debridToken: string;
  torrentPrefs?: Partial<TorrentSearchPrefs>;
  enabledDirectProviders?: DirectProviderId[];
  preferredDirectProvider?: DirectProviderId | 'auto';
  kuhiApiUrl?: string;
}

/** Streaming API for `engine`, or null when that engine is not configured / unavailable. */
export function buildStreamingApi(input: BuildStreamingApiInput): IStreamingApi | null {
  const { engine, debridProvider, debridToken, kuhiApiUrl } = input;
  if (engine === 'debrid' && !debridToken) return null;
  if (engine === 'kuhi' && !kuhiApiUrl) return null;
  try {
    return createStreamingApi({
      adapterKey: adapterKeyForEngine(engine, debridProvider),
      debridProvider,
      debridToken,
      realDebridToken: debridToken,
      torrentPrefs: input.torrentPrefs,
      enabledDirectProviders: input.enabledDirectProviders,
      preferredDirectProvider: input.preferredDirectProvider ?? 'auto',
      kuhiApiUrl,
    });
  } catch {
    return null;
  }
}
