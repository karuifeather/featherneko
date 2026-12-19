/**
 * User-facing clear actions for the settings screens. Namespace sets are derived from
 * POLICIES so newly added namespaces are covered without touching this file.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { POLICIES } from './policies';
import { clearImageCaches } from '@/utils/imageCache';
import { clearBuckets, type CacheBucket } from './index';
import { resetSourceHealth } from './source/sourceHealth';
import { resetSourceBudgets } from './source/sourceBudget';
import { CIRCUIT_CONFIG } from './source/sourceConfig';

/** Streaming, id/slug/provider mappings and user preferences: expensive to rebuild, not "responses". */
export const STREAMING_MAPPING_NAMESPACES: readonly string[] = [
  'STREAMING_SERIES',
  'SLUG_CACHE',
  'PROVIDER_SHOW_MAP',
  'KITSU_ID_MAP',
  'ID_MAPPING',
  'EPISODE_TOPIC_MAP',
  // legacy namespaces whose policies were removed (stale persisted entries may remain)
  'SLUG_RESOLUTION',
  'STREAM_PLAYBACK',
];

/** Never cleared by the partial actions (user choices). Only "everything" removes them. */
export const PREFERENCE_NAMESPACES: readonly string[] = ['STREAMING_PICK_PREFERENCE'];

const asBuckets = (ns: string[]) => ns as CacheBucket[];

/** Response caches: every policy namespace that is neither a mapping nor a preference. */
export function responseCacheNamespaces(): string[] {
  const keep = new Set([...STREAMING_MAPPING_NAMESPACES, ...PREFERENCE_NAMESPACES]);
  return Object.keys(POLICIES).filter((ns) => !keep.has(ns));
}

export function streamingMappingNamespaces(): string[] {
  return [...STREAMING_MAPPING_NAMESPACES];
}

export async function clearResponseCaches(): Promise<void> {
  await clearBuckets(asBuckets(responseCacheNamespaces()));
}

export async function clearStreamingMappingCaches(): Promise<void> {
  await clearBuckets(asBuckets(streamingMappingNamespaces()));
}

/** Everything in the cache store, including preferences. Metrics are not touched. */
export async function clearEverything(): Promise<void> {
  await clearBuckets();
  await clearImageCaches();
}

/** Close all circuits and clear budget state, including the persisted open state. */
export async function resetSourceState(): Promise<void> {
  try {
    await AsyncStorage.removeItem(CIRCUIT_CONFIG.persistKey);
  } catch {
    /* best effort */
  }
  resetSourceHealth();
  resetSourceBudgets();
}
