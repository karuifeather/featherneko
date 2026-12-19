/**
 * Abstract interface for persistent cache storage.
 * Implementations use per-entry keys, never a single giant blob.
 */

import type { CacheEntry } from '../types';

export interface CacheStorage {
  get(namespace: string, key: string): Promise<CacheEntry<unknown> | null>;
  set(entry: CacheEntry<unknown>): Promise<void>;
  /** Batched write (one storage round trip where supported). */
  setMany(entries: CacheEntry<unknown>[]): Promise<void>;
  remove(namespace: string, key: string): Promise<void>;
  /** Remove raw storage keys (as returned by listEntryStorageKeys). */
  removeStorageKeys(storageKeys: string[]): Promise<void>;
  /** All raw storage keys that hold cache entries (for orphan sweeps). */
  listEntryStorageKeys(): Promise<string[]>;
  /** Raw storage key for an index entry. */
  storageKeyFor(namespace: string, hashedKey: string): string;
  /**
   * Resolves [] only when no index has been stored yet. Rejects when an index exists but
   * cannot be read or parsed, so callers never mistake an unreadable index for an empty one.
   */
  getIndex(): Promise<IndexEntry[]>;
  /** Raw entries for storage keys (null where missing or unparseable). For orphan adoption. */
  getEntriesByStorageKeys(storageKeys: string[]): Promise<Array<CacheEntry<unknown> | null>>;
  updateIndex(entries: IndexEntry[]): Promise<void>;
}

export interface IndexEntry {
  namespace: string;
  key: string;
  hashedKey: string;
  softExpiresAt?: number;
  hardExpiresAt?: number;
  lastAccessedAt: number;
  accessCount: number;
  negative?: boolean;
  immutable?: boolean;
  /** Last time timing meta changed; the index wins over a disk entry with an older updatedAt. */
  updatedAt?: number;
  fetchedAt?: number;
  contentHash?: string;
  ttlMultiplier?: number;
  unchangedCount?: number;
}
