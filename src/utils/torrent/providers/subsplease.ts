import type { TorrentResult } from '@/utils/torrent/types';
import { extractHashFromMagnet } from '@/utils/torrent/hash';
import { torrentFetchJson } from '@/utils/torrent/torrentFetch';

interface SubsPleaseDownload {
  res?: string;
  magnet?: string;
  torrent?: string;
}

interface SubsPleaseEntry {
  show?: string;
  episode?: string;
  release_date?: string;
  downloads?: SubsPleaseDownload[];
}

export function parseSubsPleaseJson(payload: unknown): TorrentResult[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];

  const results: TorrentResult[] = [];
  for (const [key, rawEntry] of Object.entries(payload as Record<string, SubsPleaseEntry>)) {
    if (!rawEntry || typeof rawEntry !== 'object') continue;
    const show = (rawEntry.show || key).trim();
    const ep = rawEntry.episode ? String(rawEntry.episode).trim() : '';
    const date = rawEntry.release_date ? String(rawEntry.release_date).trim() : '';
    const downloads = Array.isArray(rawEntry.downloads) ? rawEntry.downloads : [];

    for (const dl of downloads) {
      const magnet = dl.magnet?.trim();
      if (!magnet) continue;
      const hash = extractHashFromMagnet(magnet);
      if (!hash) continue;

      const res = dl.res ? `${dl.res}p` : '';
      const epPart = ep ? ` - ${ep.padStart(2, '0')}` : '';
      const resPart = res ? ` (${res})` : '';
      const title = `[SubsPlease] ${show}${epPart}${resPart}`;

      results.push({
        title,
        magnet,
        hash,
        // SubsPlease JSON API does not report live seeder counts; -1 keeps it through minSeeders.
        seeders: -1,
        leechers: 0,
        size: '',
        date,
        provider: 'subsplease',
      });
    }
  }

  return results;
}

export async function searchSubsPlease(query: string): Promise<TorrentResult[]> {
  const q = query.trim();
  if (!q) return [];

  const params = new URLSearchParams({ f: 'search', tz: 'UTC', s: q });
  const url = `https://subsplease.org/api/?${params.toString()}`;
  const data = await torrentFetchJson<unknown>(url);
  return parseSubsPleaseJson(data);
}
