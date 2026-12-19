import type { TorrentResult } from '@/utils/torrent/types';
import {
  buildMagnetUri,
  decodeHtmlEntities,
  extractHashFromMagnet,
  extractHexHash,
  stripHtmlTags,
} from '@/utils/torrent/hash';
import { torrentFetchFirstOk } from '@/utils/torrent/torrentFetch';

const MIRRORS = ['https://rutracker.org', 'https://rutracker.net'];

/** Parse RuTracker tracker.php HTML rows (`tr.tCenter` with magnet or infohash attribute). */
export function parseRuTrackerHtml(html: string): TorrentResult[] {
  const results: TorrentResult[] = [];
  const rowRegex = /<tr\b[^>]*class=["'][^"']*tCenter[^"']*["'][^>]*>([\s\S]*?)<\/tr>/gi;
  let match: RegExpExecArray | null;

  while ((match = rowRegex.exec(html)) !== null) {
    const row = match[1];
    const titleMatch =
      row.match(/<a[^>]*class=["'][^"']*(?:tLink|tor-tracker)[^"']*["'][^>]*>([\s\S]*?)<\/a>/i) ??
      row.match(/<a[^>]*href=["'][^"']*viewtopic\.php\?t=\d+[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
    const title = titleMatch ? stripHtmlTags(titleMatch[1]) : '';
    if (!title) continue;

    const magnetMatch = row.match(/href=["'](magnet:\?[^"']+)["']/i);
    let magnet = magnetMatch ? decodeHtmlEntities(magnetMatch[1]) : '';
    let hash = magnet ? extractHashFromMagnet(magnet) : null;

    if (!hash) {
      const hashAttr = row.match(/data-hash=["']([a-fA-F0-9]{40})["']/i);
      hash = hashAttr?.[1]?.toLowerCase() ?? extractHexHash(row);
      if (hash) {
        magnet = buildMagnetUri(hash, title);
      }
    }

    if (!hash || !magnet) continue;

    const seedMatch = row.match(/<b[^>]*class=["'][^"']*seedmed[^"']*["'][^>]*>\s*([\d,]+)\s*<\/b>/i);
    const leechMatch = row.match(/<(?:b|td)[^>]*class=["'][^"']*leechmed[^"']*["'][^>]*>\s*([\d,]+)\s*<\/(?:b|td)>/i);
    const sizeMatch = row.match(/<u[^>]*>\s*([\d.]+\s*[KMGT]?B)\s*<\/u>/i) ??
      row.match(/>([\d.]+\s*(?:GB|MB|KB|TB|GiB|MiB))</i);

    results.push({
      title,
      magnet,
      hash,
      seeders: seedMatch ? parseInt(seedMatch[1].replace(/,/g, ''), 10) || 0 : 0,
      leechers: leechMatch ? parseInt(leechMatch[1].replace(/,/g, ''), 10) || 0 : 0,
      size: sizeMatch?.[1]?.trim() ?? '',
      date: '',
      provider: 'rutracker',
    });
  }

  return results;
}

export async function searchRuTracker(query: string): Promise<TorrentResult[]> {
  const q = query.trim();
  if (!q) return [];

  const urls = MIRRORS.map(
    (base) => `${base}/forum/tracker.php?nm=${encodeURIComponent(q)}`
  );
  const html = await torrentFetchFirstOk(urls, 'text/html,application/xhtml+xml');
  return parseRuTrackerHtml(html);
}
