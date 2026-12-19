/**
 * Per-entry AsyncStorage implementation. No single blob.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CacheEntry } from '../types';
import type { CacheStorage, IndexEntry } from './cacheStorage';
import { META_INDEX_KEY, ENTRY_PREFIX, entryStorageKey } from '../keys';
import { hashKey } from '../utils/hashing';
import { safeStringify, safeParse } from '../utils/serialization';
import { cacheWarn } from '../utils/logger';

const SCHEMA_VERSION = 1;

export class AsyncStorageCacheStorage implements CacheStorage {
  async get(namespace: string, key: string): Promise<CacheEntry<unknown> | null> {
    const hashed = hashKey(key);
    const storageKey = entryStorageKey(namespace, hashed);
    try {
      const raw = await AsyncStorage.getItem(storageKey);
      if (!raw) return null;
      const parsed = safeParse<CacheEntry<unknown> | null>(raw, null);
      if (!parsed?.meta) return null;
      if (parsed.meta.namespace !== namespace || parsed.meta.key !== key) return null;
      return parsed;
    } catch (e) {
      cacheWarn('asyncStorage get error', namespace, key, e);
      return null;
    }
  }

  async set(entry: CacheEntry<unknown>): Promise<void> {
    const { namespace, key } = entry.meta;
    const hashed = hashKey(key);
    const storageKey = entryStorageKey(namespace, hashed);
    try {
      const toStore = { ...entry, meta: { ...entry.meta, version: SCHEMA_VERSION } };
      await AsyncStorage.setItem(storageKey, safeStringify(toStore));
    } catch (e) {
      cacheWarn('asyncStorage set error', namespace, key, e);
      throw e;
    }
  }

  async setMany(entries: CacheEntry<unknown>[]): Promise<void> {
    if (entries.length === 0) return;
    const pairs: [string, string][] = entries.map((entry) => [
      entryStorageKey(entry.meta.namespace, hashKey(entry.meta.key)),
      safeStringify({ ...entry, meta: { ...entry.meta, version: SCHEMA_VERSION } }),
    ]);
    try {
      await AsyncStorage.multiSet(pairs);
    } catch (e) {
      cacheWarn('asyncStorage multiSet error', entries.length, e);
      throw e;
    }
  }

  async removeStorageKeys(storageKeys: string[]): Promise<void> {
    if (storageKeys.length === 0) return;
    try {
      await AsyncStorage.multiRemove(storageKeys);
    } catch (e) {
      cacheWarn('asyncStorage multiRemove error', e);
    }
  }

  async listEntryStorageKeys(): Promise<string[]> {
    try {
      const keys = await AsyncStorage.getAllKeys();
      const prefix = ENTRY_PREFIX + ':';
      return keys.filter((k) => k.startsWith(prefix));
    } catch {
      return [];
    }
  }

  storageKeyFor(namespace: string, hashedKey: string): string {
    return entryStorageKey(namespace, hashedKey);
  }

  async remove(namespace: string, key: string): Promise<void> {
    const hashed = hashKey(key);
    const storageKey = entryStorageKey(namespace, hashed);
    try {
      await AsyncStorage.removeItem(storageKey);
    } catch (e) {
      cacheWarn('asyncStorage remove error', namespace, key, e);
    }
  }

  async getEntriesByStorageKeys(storageKeys: string[]): Promise<Array<CacheEntry<unknown> | null>> {
    const out: Array<CacheEntry<unknown> | null> = [];
    for (let i = 0; i < storageKeys.length; i += ENTRY_READ_CHUNK) {
      const chunk = storageKeys.slice(i, i + ENTRY_READ_CHUNK);
      let rows: readonly (readonly [string, string | null])[];
      try {
        rows = await AsyncStorage.multiGet(chunk);
      } catch {
        rows = chunk.map((k) => [k, null] as const);
      }
      for (const [, raw] of rows) {
        const parsed = raw ? safeParse<CacheEntry<unknown> | null>(raw, null) : null;
        out.push(parsed?.meta && typeof parsed.meta.namespace === 'string' ? parsed : null);
      }
    }
    return out;
  }

  async getIndex(): Promise<IndexEntry[]> {
    // A read error (e.g. Android's ~2 MB CursorWindow limit) or a corrupt value rejects: the
    // caller must not treat it as "no entries" (the orphan sweep would delete every body).
    const raw = await AsyncStorage.getItem(META_INDEX_KEY);
    if (!raw) return [];
    return decodeIndex(JSON.parse(raw));
  }

  async updateIndex(entries: IndexEntry[]): Promise<void> {
    try {
      await AsyncStorage.setItem(META_INDEX_KEY, safeStringify(encodeIndex(entries)));
    } catch (e) {
      cacheWarn('asyncStorage index update error', e);
    }
  }
}

const ENTRY_READ_CHUNK = 100;

/**
 * Compact persisted index (v2): rows grouped by namespace, one positional array per entry,
 * no hashedKey (derived from the key on load). About a third of the v1 size (array of full
 * objects, ~340 B per entry), which kept the index uncomfortably close to Android's 2 MB
 * single-value read limit at the 5,000-entry cap. v1 is still read.
 *
 * Row: [key, soft, hard, lastAccessedAt, accessCount, flags, updatedAt, fetchedAt,
 *       contentHash, ttlMultiplier, unchangedCount]; flags bit 0 = negative, bit 1 = immutable.
 */
interface CompactIndexV2 {
  v: 2;
  ns: Record<string, unknown[][]>;
}

const orNull = (v: unknown) => (v === undefined ? null : v);
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

export function encodeIndex(entries: IndexEntry[]): CompactIndexV2 {
  const ns: Record<string, unknown[][]> = {};
  for (const e of entries) {
    const flags = (e.negative ? 1 : 0) | (e.immutable ? 2 : 0);
    (ns[e.namespace] ??= []).push([
      e.key,
      orNull(e.softExpiresAt),
      orNull(e.hardExpiresAt),
      e.lastAccessedAt ?? 0,
      e.accessCount ?? 0,
      flags,
      orNull(e.updatedAt),
      orNull(e.fetchedAt),
      orNull(e.contentHash),
      e.ttlMultiplier != null && e.ttlMultiplier !== 1 ? e.ttlMultiplier : null,
      e.unchangedCount ? e.unchangedCount : null,
    ]);
  }
  return { v: 2, ns };
}

export function decodeIndex(parsed: unknown): IndexEntry[] {
  if (Array.isArray(parsed)) {
    // v1: array of IndexEntry objects.
    return parsed.filter(
      (e): e is IndexEntry => !!e && typeof e.namespace === 'string' && typeof e.key === 'string'
    );
  }
  const p = parsed as Partial<CompactIndexV2> | null;
  if (!p || p.v !== 2 || typeof p.ns !== 'object' || p.ns == null) {
    throw new Error('[cache] unrecognized index format');
  }
  const out: IndexEntry[] = [];
  for (const [namespace, rows] of Object.entries(p.ns)) {
    if (!Array.isArray(rows)) continue;
    for (const r of rows) {
      if (!Array.isArray(r) || typeof r[0] !== 'string') continue;
      const key = r[0];
      const flags = num(r[5]) ?? 0;
      out.push({
        namespace,
        key,
        hashedKey: hashKey(key),
        softExpiresAt: num(r[1]),
        hardExpiresAt: num(r[2]),
        lastAccessedAt: num(r[3]) ?? 0,
        accessCount: num(r[4]) ?? 0,
        negative: (flags & 1) === 1,
        immutable: (flags & 2) === 2,
        updatedAt: num(r[6]),
        fetchedAt: num(r[7]),
        contentHash: typeof r[8] === 'string' ? r[8] : undefined,
        ttlMultiplier: num(r[9]) ?? 1,
        unchangedCount: num(r[10]) ?? 0,
      });
    }
  }
  return out;
}
