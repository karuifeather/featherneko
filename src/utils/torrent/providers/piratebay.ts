import type { TorrentResult } from '@/utils/torrent/types';
import { torrentFetchJson } from '@/utils/torrent/torrentFetch';

interface ApiBayRow {
  id?: string;
  name?: string;
  info_hash?: string;
  seeders?: string;
  leechers?: string;
  size?: string;
  added?: string;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

function rowToTorrent(row: ApiBayRow): TorrentResult | null {
  const name = row.name?.trim();
  const hash = row.info_hash?.trim().toLowerCase();
  if (!name || !hash || hash === '0'.repeat(40) || name === 'No results returned') {
    return null;
  }

  const magnet = `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(name)}`;
  const sizeBytes = parseInt(row.size ?? '0', 10) || 0;
  const added = parseInt(row.added ?? '0', 10);
  const date = added > 0 ? new Date(added * 1000).toISOString().slice(0, 10) : '';

  return {
    title: name,
    magnet,
    hash,
    seeders: parseInt(row.seeders ?? '0', 10) || 0,
    leechers: parseInt(row.leechers ?? '0', 10) || 0,
    size: formatBytes(sizeBytes),
    date,
    provider: 'piratebay',
  };
}

export async function searchPirateBay(query: string): Promise<TorrentResult[]> {
  const q = query.trim();
  if (!q) return [];

  const params = new URLSearchParams({ q, cat: '507' });
  const url = `https://apibay.org/q.php?${params.toString()}`;
  const rows = await torrentFetchJson<ApiBayRow[]>(url);
  if (!Array.isArray(rows)) return [];

  return rows
    .map(rowToTorrent)
    .filter((row): row is TorrentResult => row != null);
}
