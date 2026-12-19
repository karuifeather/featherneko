/**
 * Pure helpers for discovery-screen caching: key normalization and data-driven calendar expiry.
 */

import type { DataExpiry } from '../types';
import { hashKey } from './hashing';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

export const CALENDAR_GRACE_MS = 10 * MIN;
export const CALENDAR_MIN_SOFT_MS = 15 * MIN;
export const CALENDAR_MAX_SOFT_MS = 12 * HOUR;

/** JSON with sorted keys; functions / undefined / null / empty strings are dropped. */
export function stableStringify(value: unknown): string {
  if (value == null || typeof value === 'function') return '';
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v) || 'null').join(',')}]`;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const parts: string[] = [];
    for (const k of Object.keys(obj).sort()) {
      const s = stableStringify(obj[k]);
      if (s !== '' && s !== '""') parts.push(`${k}:${s}`);
    }
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Cache key for one page of an infinite-scroll list: query identity + variables + page. */
export function listPageKey(query: string, vars: unknown, page: number): string {
  return `${hashKey(query.replace(/\s+/g, ' ').trim())}|${stableStringify(vars)}|${page}`;
}

export function genrePageKey(
  genre: string,
  sort: string,
  status: string,
  format: string,
  page: number
): string {
  return `${genre}|${sort}|${status}|${format}|${page}`;
}

export interface SearchKeyFilters {
  year?: number | null;
  season?: string | null;
  format?: string | null;
  status?: string | null;
  genre?: string | null;
}

/** Normalized key for search results: case/whitespace-insensitive keyword + set filters. */
export function normalizeSearchKey(keyword: string, filters: SearchKeyFilters = {}): string {
  const q = keyword.trim().replace(/\s+/g, ' ').toLowerCase();
  const f = (['year', 'season', 'format', 'status', 'genre'] as const)
    .map((k) => {
      const v = filters[k];
      return v == null || v === '' ? null : `${k}=${String(v).toLowerCase()}`;
    })
    .filter(Boolean)
    .join('&');
  return `q=${q}|${f}`;
}

/**
 * Calendar soft expiry: valid until the next upcoming `airingAt` (unix seconds) in the
 * payload plus a grace, clamped to [15 min, 12 h].
 */
export function calendarExpiry(
  items: ReadonlyArray<{ airingAt?: number | null }> | null | undefined,
  nowMs: number
): DataExpiry {
  let next: number | null = null;
  for (const it of items ?? []) {
    const t = it?.airingAt;
    if (typeof t !== 'number' || !Number.isFinite(t)) continue;
    const ms = t * 1000;
    if (ms > nowMs && (next == null || ms < next)) next = ms;
  }
  const wanted = next == null ? 0 : next + CALENDAR_GRACE_MS - nowMs;
  const ttl = Math.min(Math.max(wanted, CALENDAR_MIN_SOFT_MS), CALENDAR_MAX_SOFT_MS);
  return { softExpiresAt: nowMs + ttl };
}
