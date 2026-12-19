/**
 * Adult-capable torrent search for the vault: Sukebei (Nyaa's adult sibling) via the main app's
 * Nyaa HTML parser + fetch helper. Memory only: no cache, no logging, nothing persisted.
 */
import { ensureLocalServerStarted } from '@/utils/localServer';
import { parseNyaaHtml } from '@/utils/torrent/providers/nyaa';
import { torrentFetchText } from '@/utils/torrent/torrentFetch';
import type { TorrentResult } from '@/utils/torrent/types';

const SUKEBEI_BASE = 'https://sukebei.nyaa.si';

export type VaultTorrentSearch = (query: string, signal?: AbortSignal) => Promise<TorrentResult[]>;

/** Sukebei, category "Art - Anime" (1_1), no trusted filter. Throws on network failure. */
export const searchSukebei: VaultTorrentSearch = async (query, signal) => {
  const q = query.trim();
  if (!q) return [];
  if (signal?.aborted) throw new Error('aborted');
  await ensureLocalServerStarted();
  const params = new URLSearchParams({ f: '0', c: '1_1', q, s: 'seeders', o: 'desc' });
  const html = await torrentFetchText(`${SUKEBEI_BASE}/?${params.toString()}`, 'text/html,application/xhtml+xml');
  return parseNyaaHtml(html);
};
