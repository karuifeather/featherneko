import type { TorrentResult } from '@/utils/torrent/types';
import {
  buildMagnetUri,
  decodeHtmlEntities,
  extractHashFromMagnet,
  extractHexHash,
  stripHtmlTags,
} from '@/utils/torrent/hash';
import { torrentFetchFirstOk } from '@/utils/torrent/torrentFetch';

const MIRRORS = ['https://www.limetorrents.lol', 'https://www.limetorrents.fun'];

/** Parse LimeTorrents HTML search results table (`table.table2`). */
export function parseLimeTorrentsHtml(html: string): TorrentResult[] {
  const results: TorrentResult[] = [];
  const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let match: RegExpExecArray | null;

  while ((match = rowRegex.exec(html)) !== null) {
    const row = match[1];
    if (/<th\b/i.test(row)) continue;

    const titleMatch =
      row.match(/<div[^>]*class=["'][^"']*tt-name[^"']*["'][^>]*>[\s\S]*?<a[^>]*href=["'][^"']*-torrent-\d+\.html["'][^>]*>([\s\S]*?)<\/a>/i) ??
      row.match(/<div[^>]*class=["'][^"']*tt-name[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i);
    const title = titleMatch ? stripHtmlTags(titleMatch[1]) : '';
    if (!title) continue;

    const magnetMatch = row.match(/href=["'](magnet:\?[^"']+)["']/i);
    let magnet = magnetMatch ? decodeHtmlEntities(magnetMatch[1]) : '';
    let hash = magnet ? extractHashFromMagnet(magnet) : null;

    if (!hash) {
      const itorrentMatch = row.match(/itorrents\.org\/torrent\/([a-fA-F0-9]{40})\.torrent/i);
      const anyHash = itorrentMatch?.[1]?.toLowerCase() ?? extractHexHash(row);
      if (anyHash) {
        hash = anyHash;
        magnet = buildMagnetUri(hash, title);
      }
    }

    if (!hash || !magnet) continue;

    const seedMatch = row.match(/<td[^>]*class=["'][^"']*tdseed[^"']*["'][^>]*>\s*([\d,]+)\s*<\/td>/i);
    const leechMatch = row.match(/<td[^>]*class=["'][^"']*tdleech[^"']*["'][^>]*>\s*([\d,]+)\s*<\/td>/i);
    const normalCells = [...row.matchAll(/<td[^>]*class=["'][^"']*tdnormal[^"']*["'][^>]*>([\s\S]*?)<\/td>/gi)];
    const date = normalCells[0] ? stripHtmlTags(normalCells[0][1]) : '';
    const size = normalCells[1] ? stripHtmlTags(normalCells[1][1]) : '';

    results.push({
      title,
      magnet,
      hash,
      seeders: seedMatch ? parseInt(seedMatch[1].replace(/,/g, ''), 10) || 0 : 0,
      leechers: leechMatch ? parseInt(leechMatch[1].replace(/,/g, ''), 10) || 0 : 0,
      size,
      date,
      provider: 'limetorrents',
    });
  }

  return results;
}

/** Parse LimeTorrents RSS feed (`/searchrss/<query>/`). */
export function parseLimeTorrentsRss(xml: string): TorrentResult[] {
  const results: TorrentResult[] = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xml)) !== null) {
    const item = match[1];
    const titleMatch = item.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i);
    const title = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : '';
    if (!title) continue;

    const magnetMatch = item.match(/magnet:\?[^<\s"']+/i);
    let magnet = magnetMatch ? decodeHtmlEntities(magnetMatch[0]) : '';
    let hash = magnet ? extractHashFromMagnet(magnet) : null;

    if (!hash) {
      const encMatch = item.match(/<enclosure[^>]*url=["']([^"']+)["']/i);
      const hashTagMatch = item.match(/<(?:torrent:)?infoHash>([a-fA-F0-9]{40})<\/(?:torrent:)?infoHash>/i);
      hash =
        hashTagMatch?.[1]?.toLowerCase() ??
        (encMatch ? extractHexHash(encMatch[1]) : null) ??
        extractHexHash(item);
      if (hash) {
        magnet = buildMagnetUri(hash, title);
      }
    }

    if (!hash || !magnet) continue;

    const descMatch = item.match(/<description>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/i);
    const desc = descMatch ? descMatch[1] : '';
    const seedMatch = desc.match(/Seeds:\s*(\d+)/i);
    const leechMatch = desc.match(/Leechers:\s*(\d+)/i);
    const sizeMatch = desc.match(/Size:\s*([^<,\n]+)/i) ?? item.match(/length=["'](\d+)["']/i);
    const dateMatch = item.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);

    results.push({
      title,
      magnet,
      hash,
      seeders: seedMatch ? parseInt(seedMatch[1], 10) || 0 : 0,
      leechers: leechMatch ? parseInt(leechMatch[1], 10) || 0 : 0,
      size: sizeMatch?.[1]?.trim() ?? '',
      date: dateMatch?.[1]?.trim() ?? '',
      provider: 'limetorrents',
    });
  }

  return results;
}

export async function searchLimeTorrents(query: string): Promise<TorrentResult[]> {
  const q = query.trim();
  if (!q) return [];

  const slug = encodeURIComponent(q.replace(/\s+/g, '-'));
  const htmlUrls = MIRRORS.map((base) => `${base}/search/anime/${slug}/`);
  try {
    const html = await torrentFetchFirstOk(htmlUrls, 'text/html,application/xhtml+xml');
    const parsed = parseLimeTorrentsHtml(html);
    if (parsed.length > 0) return parsed;
  } catch {
    // Fall back to RSS search feed
  }

  const rssUrls = MIRRORS.map((base) => `${base}/searchrss/${encodeURIComponent(q)}/`);
  const rss = await torrentFetchFirstOk(rssUrls, 'application/rss+xml,application/xml,text/xml');
  return parseLimeTorrentsRss(rss);
}
