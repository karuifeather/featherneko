/**
 * Persisted "last stream that actually played" per (series, episode, audio, engine kind).
 *
 * Re-entering an episode (back -> continue watching, app restart) tries this first instead of
 * re-running the provider hunt / torrent search. Only written once playback has really started,
 * and dropped as soon as it fails so a dead link can never be served twice.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { StreamResult, StreamSource } from '@/utils/streamingApi';
import type { TorrentResult } from '@/utils/torrent/types';

export type LastWorkingKind = 'direct' | 'torrent';

export type LastWorkingStream =
  | { kind: 'direct'; result: StreamResult; savedAt: number }
  | { kind: 'torrent'; torrent: TorrentResult; savedAt: number };

/** Signed HLS/provider URLs go stale; torrents re-resolve through debrid so they last longer. */
export const DIRECT_MAX_AGE_MS = 3 * 60 * 60 * 1000;
export const TORRENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 60;
// v2: v1 entries carried subtitle lists without the Referer headers the subtitle CDN requires.
const PREFIX = 'lws:v2:';
const INDEX_KEY = `${PREFIX}index`;

export function buildLastWorkingKey(parts: {
  kind: LastWorkingKind;
  animeKey: string;
  episode: number;
  audio: 'sub' | 'dub';
}): string {
  return `${PREFIX}${parts.kind}:${parts.animeKey}:${parts.episode}:${parts.audio}`;
}

export function isFresh(entry: LastWorkingStream, now = Date.now()): boolean {
  const max = entry.kind === 'direct' ? DIRECT_MAX_AGE_MS : TORRENT_MAX_AGE_MS;
  return now - entry.savedAt < max;
}

/** Put the stream that worked first, keeping the rest as in-order fallbacks. */
export function withWorkingSourceFirst(result: StreamResult, workingIndex: number): StreamResult {
  const list = result.sources;
  if (workingIndex <= 0 || workingIndex >= list.length) return result;
  const working: StreamSource = list[workingIndex];
  return { ...result, sources: [working, ...list.filter((_, i) => i !== workingIndex)] };
}

export async function getLastWorking(key: string): Promise<LastWorkingStream | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const entry = JSON.parse(raw) as LastWorkingStream;
    if (!entry || (entry.kind !== 'direct' && entry.kind !== 'torrent') || !isFresh(entry)) {
      AsyncStorage.removeItem(key).catch(() => {});
      return null;
    }
    if (entry.kind === 'direct' && !entry.result?.sources?.length) return null;
    if (entry.kind === 'torrent' && !entry.torrent?.hash) return null;
    return entry;
  } catch {
    return null;
  }
}

export async function setLastWorking(key: string, entry: LastWorkingStream): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(entry));
    const rawIdx = await AsyncStorage.getItem(INDEX_KEY);
    const idx: string[] = rawIdx ? (JSON.parse(rawIdx) as string[]) : [];
    const next = [key, ...idx.filter((k) => k !== key)];
    const evicted = next.splice(MAX_ENTRIES);
    await AsyncStorage.setItem(INDEX_KEY, JSON.stringify(next));
    if (evicted.length) await AsyncStorage.multiRemove(evicted);
  } catch {
    /* best effort */
  }
}

export async function clearLastWorking(key: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(key);
  } catch {
    /* best effort */
  }
}
