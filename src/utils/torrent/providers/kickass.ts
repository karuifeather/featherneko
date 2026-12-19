import type { TorrentResult } from '@/utils/torrent/types';
import {
  decodeHtmlEntities,
  extractHashFromMagnet,
  stripHtmlTags,
} from '@/utils/torrent/hash';
import { torrentFetchFirstOk } from '@/utils/torrent/torrentFetch';

const MIRRORS = [
  'https://kickasstorrents.to',
  'https://katcr.co',
  'https://kick4ss.com',
];

function extractMagnetFromRow(row: string): string | null {
  const direct = row.match(/href=["'](magnet:\?[^"']+)["']/i);
  if (direct) return decodeHtmlEntities(direct[1]);

  const wrapped = row.match(/url=(magnet%3A[^"'&\s]+)/i);
  if (wrapped) {
    try {
      return decodeURIComponent(wrapped[1]);
    } catch {
      return null;
    }
  }
  return null;
}

/** Parse KickassTorrents HTML search table (`tr.odd` / `tr.even`). */
export function parseKickassHtml(html: string): TorrentResult[] {
  const results: TorrentResult[] = [];
  const rowRegex = /<tr\b[^>]*class=["'][^"']*(?:odd|even)[^"']*["'][^>]*>([\s\S]*?)<\/tr>/gi;
  let match: RegExpExecArray | null;

  while ((match = rowRegex.exec(html)) !== null) {
    const row = match[1];
    const magnet = extractMagnetFromRow(row);
    if (!magnet) continue;

    const hash = extractHashFromMagnet(magnet);
    if (!hash) continue;

    const titleMatch = row.match(/<a[^>]*class=["'][^"']*cellMainLink[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
    const title = titleMatch ? stripHtmlTags(titleMatch[1]) : '';
    if (!title) continue;

    const seedMatch = row.match(/<td[^>]*class=["'][^"']*green[^"']*["'][^>]*>\s*([\d,]+)\s*<\/td>/i);
    const leechMatch = row.match(/<td[^>]*class=["'][^"']*red[^"']*["'][^>]*>\s*([\d,]+)\s*<\/td>/i);
    const sizeMatch = row.match(/<td[^>]*class=["'][^"']*nobr[^"']*["'][^>]*>([\s\S]*?)<\/td>/i);
    const dateMatch = row.match(/<td[^>]*title=["']([^"']+)["'][^>]*>[^<]*ago[^<]*<\/td>/i);

    results.push({
      title,
      magnet,
      hash,
      seeders: seedMatch ? parseInt(seedMatch[1].replace(/,/g, ''), 10) || 0 : 0,
      leechers: leechMatch ? parseInt(leechMatch[1].replace(/,/g, ''), 10) || 0 : 0,
      size: sizeMatch ? stripHtmlTags(sizeMatch[1]) : '',
      date: dateMatch?.[1]?.trim() ?? '',
      provider: 'kickass',
    });
  }

  return results;
}

export async function searchKickass(query: string): Promise<TorrentResult[]> {
  const q = query.trim();
  if (!q) return [];

  const urls = MIRRORS.map((base) => `${base}/usearch/${encodeURIComponent(q)}/`);
  const html = await torrentFetchFirstOk(urls, 'text/html,application/xhtml+xml');
  return parseKickassHtml(html);
}
