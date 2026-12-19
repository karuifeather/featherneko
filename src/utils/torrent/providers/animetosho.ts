import type { TorrentResult } from '@/utils/torrent/types';
import { extractHashFromMagnet } from '@/utils/torrent/hash';
import { torrentFetchJson } from '@/utils/torrent/torrentFetch';

interface AnimeToshoRow {
  title?: string;
  magnet_uri?: string;
  info_hash?: string;
  seeders?: number;
  leechers?: number;
  total_size?: number;
  timestamp?: number;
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

function rowToTorrent(row: AnimeToshoRow): TorrentResult | null {
  const magnet = row.magnet_uri?.trim();
  const title = row.title?.trim();
  if (!magnet || !title) return null;

  const hash = (row.info_hash?.trim().toLowerCase() || extractHashFromMagnet(magnet)) ?? '';
  if (!hash) return null;

  const ts = row.timestamp ? new Date(row.timestamp * 1000) : null;
  const date = ts ? ts.toISOString().slice(0, 10) : '';

  return {
    title,
    magnet,
    hash,
    seeders: row.seeders ?? 0,
    leechers: row.leechers ?? 0,
    size: formatBytes(row.total_size ?? 0),
    date,
    provider: 'animetosho',
  };
}

export async function searchAnimeTosho(query: string): Promise<TorrentResult[]> {
  const q = query.trim();
  if (!q) return [];

  const params = new URLSearchParams({
    only_tor: '1',
    q,
    limit: '50',
  });
  const url = `https://feed.animetosho.org/json?${params.toString()}`;
  const rows = await torrentFetchJson<AnimeToshoRow[]>(url);
  if (!Array.isArray(rows)) return [];

  return rows
    .map(rowToTorrent)
    .filter((row): row is TorrentResult => row != null);
}
