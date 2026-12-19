import type { TorrentResult } from '@/utils/torrent/types';
import { decodeHtmlEntities, extractHashFromMagnet } from '@/utils/torrent/hash';
import { torrentFetchText } from '@/utils/torrent/torrentFetch';

export function parseTokyoToshoHtml(html: string): TorrentResult[] {
  const results: TorrentResult[] = [];
  const rowRegex = /<tr class="(?:alt)?grouping">([\s\S]*?)<\/tr>/gi;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = rowRegex.exec(html)) !== null) {
    const row = rowMatch[1];
    const magnetMatch = row.match(/href="(magnet:\?[^"]+)"/i);
    if (!magnetMatch) continue;

    const magnet = decodeHtmlEntities(magnetMatch[1]);
    const hash = extractHashFromMagnet(magnet);
    if (!hash) continue;

    const titleMatch = row.match(/details\.php\?id=\d+">([^<]+)<\/a>/i);
    const title = decodeHtmlEntities(titleMatch?.[1] ?? '').trim();
    if (!title) continue;

    const sizeMatch = row.match(/Size:\s*([^|]+)/i);
    const dateMatch = row.match(/Date:\s*([^|]+)/i);

    results.push({
      title,
      magnet,
      hash,
      // Tokyo Toshokan HTML does not expose seeder counts; use -1 so minSeeders filter keeps them.
      seeders: -1,
      leechers: 0,
      size: sizeMatch?.[1]?.trim() ?? '',
      date: dateMatch?.[1]?.trim() ?? '',
      provider: 'tokyotosho',
    });
  }

  return results;
}

export async function searchTokyoTosho(query: string): Promise<TorrentResult[]> {
  const q = query.trim();
  if (!q) return [];

  const params = new URLSearchParams({ terms: q, type: '0' });
  const url = `https://www.tokyotosho.info/search.php?${params.toString()}`;
  const html = await torrentFetchText(url, 'text/html,application/xhtml+xml');
  return parseTokyoToshoHtml(html);
}
