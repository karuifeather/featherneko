import type { TorrentResult } from '@/utils/torrent/types';
import {
  decodeHtmlEntities,
  extractHashFromMagnet,
  stripHtmlTags,
} from '@/utils/torrent/hash';
import { torrentFetchText } from '@/utils/torrent/torrentFetch';

/** Parse TorrentGalaxy search results (`div.tgxtablerow`). */
export function parseTorrentGalaxyHtml(html: string): TorrentResult[] {
  const results: TorrentResult[] = [];
  const blocks = html.split(/<div[^>]*class=["'][^"']*tgxtablerow[^"']*["'][^>]*>/i).slice(1);

  for (const rawBlock of blocks) {
    const magnetMatch = rawBlock.match(/href=["'](magnet:\?[^"']+)["']/i);
    if (!magnetMatch) continue;

    const magnet = decodeHtmlEntities(magnetMatch[1]);
    const hash = extractHashFromMagnet(magnet);
    if (!hash) continue;

    const titleMatch =
      rawBlock.match(/<a[^>]*class=["'][^"']*txlight[^"']*["'][^>]*>([\s\S]*?)<\/a>/i) ??
      rawBlock.match(/<a[^>]*href=["']\/torrent\/\d+[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
    const title = titleMatch ? stripHtmlTags(titleMatch[1]) : '';
    if (!title) continue;

    const seedMatch =
      rawBlock.match(/color=["']?green["']?[^>]*>(?:<[^>]+>)*\s*([\d,]+)\s*</i) ??
      rawBlock.match(/color:\s*green[^>]*>(?:<[^>]+>)*\s*([\d,]+)\s*</i);
    const leechMatch =
      rawBlock.match(/color=["']?(?:red|#ff0000)["']?[^>]*>(?:<[^>]+>)*\s*([\d,]+)\s*</i) ??
      rawBlock.match(/color:\s*(?:red|#ff0000)[^>]*>(?:<[^>]+>)*\s*([\d,]+)\s*</i);
    const sizeMatch = rawBlock.match(/<span[^>]*class=["'][^"']*badge[^"']*["'][^>]*>\s*([\d.]+\s*[KMGT]?i?B)\s*<\/span>/i);
    const dateMatch = rawBlock.match(/(\d{2}\/\d{2}\/\d{2,4}|\d{4}-\d{2}-\d{2})/);

    results.push({
      title,
      magnet,
      hash,
      seeders: seedMatch ? parseInt(seedMatch[1].replace(/,/g, ''), 10) || 0 : 0,
      leechers: leechMatch ? parseInt(leechMatch[1].replace(/,/g, ''), 10) || 0 : 0,
      size: sizeMatch?.[1]?.trim() ?? '',
      date: dateMatch?.[1]?.trim() ?? '',
      provider: 'torrentgalaxy',
    });
  }

  return results;
}

export async function searchTorrentGalaxy(query: string): Promise<TorrentResult[]> {
  const q = query.trim();
  if (!q) return [];

  const params = new URLSearchParams({ search: q, cat: '28' });
  const url = `https://torrentgalaxy.to/torrents.php?${params.toString()}`;
  const html = await torrentFetchText(url, 'text/html,application/xhtml+xml');
  return parseTorrentGalaxyHtml(html);
}
