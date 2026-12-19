import type { TorrentResult } from '@/utils/torrent/types';
import {
  decodeHtmlEntities,
  extractHashFromMagnet,
  stripHtmlTags,
} from '@/utils/torrent/hash';
import { torrentFetchText } from '@/utils/torrent/torrentFetch';

/** Parse AniDex search HTML table into torrent rows. */
export function parseAniDexHtml(html: string): TorrentResult[] {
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
      row.match(/<a[^>]*class=["'][^"']*torrent[^"']*["'][^>]*>([\s\S]*?)<\/a>/i) ??
      row.match(/<a[^>]*href=["']\/?torrent\/\d+[^"']*["'][^>]*>([\s\S]*?)<\/a>/i) ??
      row.match(/<td[^>]*class=["'][^"']*name[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i);
    const title = titleMatch ? stripHtmlTags(titleMatch[1]) : '';
    if (!title) continue;

    const seedMatch = row.match(/<td[^>]*class=["'][^"']*(?:text-success|seeds?)[^"']*["'][^>]*>\s*(\d+)\s*<\/td>/i);
    const leechMatch = row.match(/<td[^>]*class=["'][^"']*(?:text-danger|peers?|leech(?:ers)?)[^"']*["'][^>]*>\s*(\d+)\s*<\/td>/i);
    const sizeMatch = row.match(/<td[^>]*>\s*([\d.]+\s*[KMGT]?i?B)\s*<\/td>/i);
    const dateMatch = row.match(/(\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?)/);

    results.push({
      title,
      magnet,
      hash,
      seeders: seedMatch ? parseInt(seedMatch[1], 10) || 0 : 0,
      leechers: leechMatch ? parseInt(leechMatch[1], 10) || 0 : 0,
      size: sizeMatch?.[1]?.trim() ?? '',
      date: dateMatch?.[1]?.trim() ?? '',
      provider: 'anidex',
    });
  }

  return results;
}

export async function searchAniDex(query: string): Promise<TorrentResult[]> {
  const q = query.trim();
  if (!q) return [];

  const params = new URLSearchParams({ q, id: '1', lang_id: '1' });
  const url = `https://anidex.info/?${params.toString()}`;
  const html = await torrentFetchText(url, 'text/html,application/xhtml+xml');
  return parseAniDexHtml(html);
}
