import Bottleneck from 'bottleneck';
import type { TorrentResult } from '@/utils/torrent/types';
import { decodeHtmlEntities, extractHashFromMagnet } from '@/utils/torrent/hash';
import { ensureLocalServerStarted } from '@/utils/localServer';
import { torrentFetchText } from '@/utils/torrent/torrentFetch';
import { getNyaaProxyBaseUrl } from '@/utils/streamingEnv';

const NYAA_BASE = 'https://nyaa.si';
const NYAA_PAGE_SIZE = 75;
const searchLimiter = new Bottleneck({ maxConcurrent: 1, minTime: 1500 });

function buildNyaaUrl(query: string, page?: number): string {
  const params = new URLSearchParams({ f: '0', c: '1_2', q: query.trim() });
  if (page != null && page > 1) params.set('p', String(page));
  const proxy = getNyaaProxyBaseUrl();
  if (proxy) return `${proxy}?${params.toString()}`;
  return `${NYAA_BASE}/?${params.toString()}`;
}

function parseNyaaTitle(row: string): string {
  const legacy = row.match(/class="torrent-title"[\s\S]*?<a[^>]*title="([^"]*)"[^>]*>/i);
  if (legacy?.[1]) return decodeHtmlEntities(legacy[1]).trim();

  const titledView = row.match(/<a[^>]*href="\/view\/\d+"[^>]*title="([^"]*)"[^>]*>/i);
  if (titledView?.[1]) return decodeHtmlEntities(titledView[1]).trim();

  const textView = row.match(/<a[^>]*href="\/view\/\d+"[^>]*>([^<]+)<\/a>/i);
  return decodeHtmlEntities(textView?.[1] ?? '').trim();
}

function parseNyaaStats(row: string): { seeders: number; leechers: number } {
  const legacySeeders = row.match(/<td[^>]*class="[^"]*text-success[^"]*"[^>]*>\s*(\d+)\s*<\/td>/i);
  const legacyLeechers = row.match(/<td[^>]*class="[^"]*text-danger[^"]*"[^>]*>\s*(\d+)\s*<\/td>/i);
  if (legacySeeders || legacyLeechers) {
    return {
      seeders: legacySeeders ? parseInt(legacySeeders[1], 10) || 0 : 0,
      leechers: legacyLeechers ? parseInt(legacyLeechers[1], 10) || 0 : 0,
    };
  }

  const afterDate = row.split(/data-timestamp="\d+"/i)[1];
  if (!afterDate) return { seeders: 0, leechers: 0 };

  const numericCells = [
    ...afterDate.matchAll(/<td[^>]*class="[^"]*text-center[^"]*"[^>]*>\s*(\d+)\s*<\/td>/gi),
  ];
  if (numericCells.length >= 2) {
    const seedersIdx = Math.max(0, numericCells.length - 3);
    return {
      seeders: parseInt(numericCells[seedersIdx][1], 10) || 0,
      leechers: parseInt(numericCells[seedersIdx + 1][1], 10) || 0,
    };
  }

  return { seeders: 0, leechers: 0 };
}

/** Parse Nyaa HTML results table into torrent rows. */
export function parseNyaaHtml(html: string): TorrentResult[] {
  const results: TorrentResult[] = [];
  const rowRegex = /<tr[^>]*class="(?:success|danger|default|warning)"[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = rowRegex.exec(html)) !== null) {
    const row = rowMatch[1];
    const magnetMatch = row.match(/href="(magnet:\?[^"]+)"/i);
    if (!magnetMatch) continue;

    const magnet = decodeHtmlEntities(magnetMatch[1]);
    const hash = extractHashFromMagnet(magnet);
    if (!hash) continue;

    const title = parseNyaaTitle(row);
    if (!title) continue;

    const { seeders, leechers } = parseNyaaStats(row);
    const sizeMatch = row.match(/<td[^>]*class="[^"]*text-center[^"]*"[^>]*>\s*([\d.]+\s*[KMGT]?i?B)\s*<\/td>/i);
    const dateMatch = row.match(/<td[^>]*data-timestamp="\d+"[^>]*>\s*([^<]+?)\s*<\/td>/i);

    results.push({
      title,
      magnet,
      hash,
      seeders,
      leechers,
      size: sizeMatch?.[1]?.trim() ?? '',
      date: dateMatch?.[1]?.trim() ?? '',
      provider: 'nyaa',
    });
  }

  return results;
}

export async function searchNyaa(query: string, page?: number): Promise<TorrentResult[]> {
  const q = query.trim();
  if (!q) return [];

  return searchLimiter.schedule(async () => {
    await ensureLocalServerStarted();
    const url = buildNyaaUrl(q, page);
    const html = await torrentFetchText(url, 'text/html,application/xhtml+xml');
    return parseNyaaHtml(html);
  });
}

export function nyaaPageHasNext(resultCount: number, page?: number): boolean {
  return resultCount >= NYAA_PAGE_SIZE && (page ?? 1) < 10;
}
