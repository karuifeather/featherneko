/**
 * UI-facing view of source health: maps the circuit breaker / failure tracking in sourceHealth.ts
 * to ok / degraded / down rows, the metadata-fallback banner, and the playback failure message.
 * Pure selectors (plus readSourceHealth, which only reads in-memory state): no network calls.
 */

import type { SourceHealth } from '../types';
import { getSourceSnapshot, listKnownSources, type SourceSnapshot } from './sourceHealth';
import { isProviderHostSource, type NetSource } from './sourceConfig';

export type SourceStatus = 'ok' | 'degraded' | 'down';

export interface SourceHealthRow {
  source: NetSource;
  label: string;
  status: SourceStatus;
  health: SourceHealth;
  /** Epoch ms of the last recorded failure; 0 = none this session. */
  lastFailure: number;
  /** Epoch ms when an open circuit / rate limit lifts; 0 = not waiting. */
  retryAt: number;
}

export interface MetadataHealth {
  /** AniList is not ok, so screens may be showing fallback (Jikan / Kitsu) or cached data. */
  degraded: boolean;
  anilist: SourceStatus;
  /** Fallback metadata sources that are not down. */
  fallbacksUp: string[];
  /** Banner text, null when AniList is fine. */
  message: string | null;
}

export interface SourceHealthSummary {
  rows: SourceHealthRow[];
  metadata: MetadataHealth;
}

/** Sources always listed (in this order), whether or not they were used this session. */
export const CORE_SOURCES: NetSource[] = ['anilist', 'jikan', 'kitsu', 'mal', 'aniskip', 'anizip', 'animefillerlist'];

const SOURCE_LABELS: Partial<Record<string, string>> = {
  anilist: 'AniList',
  jikan: 'Jikan',
  kitsu: 'Kitsu',
  mal: 'MyAnimeList',
  aniskip: 'AniSkip',
  anizip: 'ani.zip',
  animefillerlist: 'Anime Filler List',
  nyaa: 'Nyaa',
  realdebrid: 'Real-Debrid',
};

/** Sources that are not network services with a breaker (aggregates / local). */
const HIDDEN_SOURCES = new Set<string>(['provider', 'derived', 'local']);

export function sourceStatusOf(health: SourceHealth): SourceStatus {
  if (health === 'open') return 'down';
  if (health === 'healthy') return 'ok';
  return 'degraded';
}

export function defaultSourceLabel(source: NetSource): string {
  if (isProviderHostSource(source)) return source.slice('provider:'.length);
  return SOURCE_LABELS[source] ?? source;
}

type SnapshotLike = Pick<SourceSnapshot, 'source' | 'health' | 'lastFailure' | 'openUntil' | 'rateLimitedUntil' | 'circuit'>;

export function toSourceHealthRow(
  snap: SnapshotLike,
  now: number,
  labelFor: (source: NetSource) => string = defaultSourceLabel
): SourceHealthRow {
  let retryAt = 0;
  if (snap.circuit === 'open' && snap.openUntil > now) retryAt = snap.openUntil;
  else if (snap.rateLimitedUntil > now) retryAt = snap.rateLimitedUntil;
  return {
    source: snap.source,
    label: labelFor(snap.source),
    status: sourceStatusOf(snap.health),
    health: snap.health,
    lastFailure: snap.lastFailure,
    retryAt,
  };
}

/** Core sources first (fixed order), then other seen sources (provider hosts) sorted by label. */
export function orderSourceRows(rows: SourceHealthRow[]): SourceHealthRow[] {
  const rank = (s: NetSource) => {
    const i = CORE_SOURCES.indexOf(s);
    return i < 0 ? CORE_SOURCES.length : i;
  };
  return [...rows].sort((a, b) => rank(a.source) - rank(b.source) || a.label.localeCompare(b.label));
}

const FALLBACK_SOURCES: NetSource[] = ['jikan', 'kitsu'];

export function selectMetadataHealth(rows: SourceHealthRow[]): MetadataHealth {
  const by = new Map(rows.map((r) => [r.source, r]));
  const anilist = by.get('anilist')?.status ?? 'ok';
  const fallbacksUp = FALLBACK_SOURCES.map((s) => by.get(s))
    .filter((r): r is SourceHealthRow => !!r && r.status !== 'down')
    .map((r) => r.label);
  if (anilist === 'ok') return { degraded: false, anilist, fallbacksUp, message: null };
  const what = anilist === 'down' ? 'AniList is unavailable' : 'AniList is having trouble';
  const message = fallbacksUp.length
    ? `${what}. Showing data from ${fallbacksUp.join(' / ')} and cache.`
    : `${what}. Showing cached data.`;
  return { degraded: true, anilist, fallbacksUp, message };
}

export function buildSourceHealthSummary(
  snaps: SnapshotLike[],
  now: number,
  labelFor?: (source: NetSource) => string
): SourceHealthSummary {
  const rows = orderSourceRows(
    snaps.filter((s) => !HIDDEN_SOURCES.has(s.source)).map((s) => toSourceHealthRow(s, now, labelFor))
  );
  return { rows, metadata: selectMetadataHealth(rows) };
}

/** Read current health of the core sources plus every source seen this session. */
export function readSourceHealth(now = Date.now(), labelFor?: (source: NetSource) => string): SourceHealthSummary {
  const sources = new Set<NetSource>(CORE_SOURCES);
  for (const s of listKnownSources()) sources.add(s);
  return buildSourceHealthSummary(
    [...sources].map((s) => getSourceSnapshot(s)),
    now,
    labelFor
  );
}

/** Stable key for "did anything visible change" checks. */
export function sourceHealthKey(summary: SourceHealthSummary): string {
  return summary.rows.map((r) => `${r.source}:${r.status}:${r.lastFailure}:${r.retryAt}`).join('|');
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export interface TriedProvider {
  name: string;
  status?: SourceStatus;
}

/**
 * Playback failure detail: which providers were tried and which of them are down (circuit open)
 * or degraded right now. Null when nothing was tried.
 */
export function describeProviderFailure(tried: TriedProvider[]): string | null {
  if (!tried.length) return null;
  const names = [...new Set(tried.map((t) => t.name))];
  const parts = [`Tried ${joinNames(names)}.`];
  const down = [...new Set(tried.filter((t) => t.status === 'down').map((t) => t.name))];
  const degraded = [...new Set(tried.filter((t) => t.status === 'degraded').map((t) => t.name))];
  if (down.length) parts.push(`Currently down: ${joinNames(down)}.`);
  if (degraded.length) parts.push(`Having trouble: ${joinNames(degraded)}.`);
  return parts.join(' ');
}

export const SOURCE_STATUS_LABEL: Record<SourceStatus, string> = { ok: 'OK', degraded: 'Degraded', down: 'Down' };

function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} d`;
}

/** "Last failure 3 min ago · retry in 45s", or "No failures" for a clean source. */
export function formatSourceRowDetail(row: SourceHealthRow, now: number): string {
  const parts: string[] = [];
  parts.push(row.lastFailure > 0 ? `Last failure ${formatDuration(now - row.lastFailure)} ago` : 'No failures');
  if (row.retryAt > now) parts.push(`retry in ${formatDuration(row.retryAt - now)}`);
  if (row.health === 'rate_limited') parts.push('rate limited');
  return parts.join(' · ');
}
