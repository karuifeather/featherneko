import type { TorrentResult } from '@/utils/torrent/types';
import {
  buildMagnetUri,
  decodeHtmlEntities,
  extractHashFromMagnet,
  stripHtmlTags,
} from '@/utils/torrent/hash';
import { torrentFetchText } from '@/utils/torrent/torrentFetch';

interface EztvApiTorrent {
  title?: string;
  filename?: string;
  hash?: string;
  magnet_url?: string;
  seeds?: number;
  peers?: number;
  size_bytes?: string | number;
  date_released_unix?: number;
}

interface EztvApiResponse {
  torrents?: EztvApiTorrent[];
}

function formatBytes(raw: string | number | undefined): string {
  const bytes = typeof raw === 'number' ? raw : parseInt(String(raw ?? '0'), 10);
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let val = bytes;
  let unit = 0;
  while (val >= 1024 && unit < units.length - 1) {
    val /= 1024;
    unit += 1;
  }
  return `${val < 10 ? val.toFixed(1) : Math.round(val)} ${units[unit]}`;
}

/** Parse EZTV HTML search table (`tr.forum_header_border`). */
export function parseEztvHtml(html: string): TorrentResult[] {
  const results: TorrentResult[] = [];
  const rowRegex = /<tr[^>]*name=["']hover["'][^>]*>([\s\S]*?)<\/tr>/gi;
  let match: RegExpExecArray | null;

  while ((match = rowRegex.exec(html)) !== null) {
    const row = match[1];
    const magnetMatch = row.match(/href=["'](magnet:\?[^"']+)["']/i);
    if (!magnetMatch) continue;

    const magnet = decodeHtmlEntities(magnetMatch[1]);
    const hash = extractHashFromMagnet(magnet);
    if (!hash) continue;

    const titleMatch = row.match(/<a[^>]*class=["'][^"']*epinfo[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
    const title = titleMatch ? stripHtmlTags(titleMatch[1]) : '';
    if (!title) continue;

    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => stripHtmlTags(c[1]));
    const size = cells.find((c) => /^\d+(?:\.\d+)?\s*[KMGT]?i?B$/i.test(c)) ?? '';
    const date = cells.find((c) => /(?:ago|\d{4}-\d{2}-\d{2}|^\d+[dhwm])/i.test(c)) ?? '';
    const seedCell = [...cells].reverse().find((c) => /^\d+$/.test(c));

    results.push({
      title,
      magnet,
      hash,
      seeders: seedCell ? parseInt(seedCell, 10) || 0 : 0,
      leechers: 0,
      size,
      date,
      provider: 'eztv',
    });
  }

  return results;
}

/** Parse EZTV JSON API payload (`/api/get-torrents`), optionally filtering by query tokens. */
export function parseEztvJson(payload: unknown, query?: string): TorrentResult[] {
  const data = payload as EztvApiResponse | null;
  const rows = Array.isArray(data?.torrents) ? data.torrents : [];
  const tokens = (query ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  const results: TorrentResult[] = [];
  for (const row of rows) {
    const title = (row.title || row.filename || '').trim();
    if (!title) continue;
    if (tokens.length > 0 && !tokens.every((t) => title.toLowerCase().includes(t))) {
      continue;
    }

    const magnet = row.magnet_url?.trim() || (row.hash ? buildMagnetUri(row.hash, title) : '');
    const hash = (row.hash?.trim().toLowerCase() || (magnet ? extractHashFromMagnet(magnet) : null)) ?? '';
    if (!hash || !magnet) continue;

    const date = row.date_released_unix
      ? new Date(row.date_released_unix * 1000).toISOString().slice(0, 10)
      : '';

    results.push({
      title,
      magnet,
      hash,
      seeders: Number(row.seeds ?? 0) || 0,
      leechers: Number(row.peers ?? 0) || 0,
      size: formatBytes(row.size_bytes),
      date,
      provider: 'eztv',
    });
  }

  return results;
}

export async function searchEztv(query: string): Promise<TorrentResult[]> {
  const q = query.trim();
  if (!q) return [];

  const slug = encodeURIComponent(q.replace(/\s+/g, '-'));
  const url = `https://eztv.re/search/${slug}`;
  const html = await torrentFetchText(url, 'text/html,application/xhtml+xml');
  return parseEztvHtml(html);
}
