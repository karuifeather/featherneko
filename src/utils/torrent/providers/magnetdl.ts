import type { TorrentResult } from '@/utils/torrent/types';
import {
  decodeHtmlEntities,
  extractHashFromMagnet,
  stripHtmlTags,
} from '@/utils/torrent/hash';
import { torrentFetchText } from '@/utils/torrent/torrentFetch';

/** Parse MagnetDL HTML results table (`table.download`). */
export function parseMagnetDlHtml(html: string): TorrentResult[] {
  const results: TorrentResult[] = [];
  const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let match: RegExpExecArray | null;

  while ((match = rowRegex.exec(html)) !== null) {
    const row = match[1];
    if (/<th\b/i.test(row)) continue;

    const magnetMatch = row.match(/href=["'](magnet:\?[^"']+)["']/i);
    if (!magnetMatch) continue;

    const magnet = decodeHtmlEntities(magnetMatch[1]);
    const hash = extractHashFromMagnet(magnet);
    if (!hash) continue;

    const titleMatch =
      row.match(/<td[^>]*class=["'][^"']*\bn\b[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i) ??
      row.match(/<a[^>]*title=["']([^"']+)["'][^>]*>/i);
    const title = titleMatch ? stripHtmlTags(titleMatch[1]) : '';
    if (!title) continue;

    const seedMatch = row.match(/<td[^>]*class=["'][^"']*\bs\b[^"']*["'][^>]*>\s*([\d,]+)\s*<\/td>/i);
    const leechMatch = row.match(/<td[^>]*class=["'][^"']*\bl\b[^"']*["'][^>]*>\s*([\d,]+)\s*<\/td>/i);

    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => stripHtmlTags(c[1]));
    const size = cells.find((c) => /^\d+(?:\.\d+)?\s*[KMGT]?B$/i.test(c)) ?? '';
    const date = cells.find((c) => /(?:ago|yesterday|today|\d{4}-\d{2}-\d{2})/i.test(c)) ?? '';

    const seeders = seedMatch
      ? parseInt(seedMatch[1].replace(/,/g, ''), 10) || 0
      : parseInt(cells[cells.length - 2] ?? '0', 10) || 0;
    const leechers = leechMatch
      ? parseInt(leechMatch[1].replace(/,/g, ''), 10) || 0
      : parseInt(cells[cells.length - 1] ?? '0', 10) || 0;

    results.push({
      title,
      magnet,
      hash,
      seeders,
      leechers,
      size,
      date,
      provider: 'magnetdl',
    });
  }

  return results;
}

export async function searchMagnetDl(query: string): Promise<TorrentResult[]> {
  const q = query.trim();
  if (!q) return [];

  const slug = q
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) return [];

  const first = slug[0];
  const url = `https://www.magnetdl.com/${first}/${slug}/`;
  const html = await torrentFetchText(url, 'text/html,application/xhtml+xml');
  return parseMagnetDlHtml(html);
}
