import { directFetchJson, directFetchText } from '@/utils/direct/http';
import type { DirectProviderModule, DirectStream } from '@/utils/direct/types';

const BASE = 'https://epeng.animeapps.top';

interface AnibdServerGroup {
  server_name?: string;
  server_data?: { name?: string | number; slug?: string | number; link?: string }[];
}

function audioFromServerName(name = ''): 'sub' | 'dub' {
  return /dub/i.test(name) ? 'dub' : 'sub';
}

export function extractAnibdVideoUrl(html: string, origin: string): string | null {
  const m = html.match(/videoUrl\s*:\s*"([^"]+)"/);
  if (!m?.[1]) return null;
  const raw = m[1];
  if (/^https?:\/\//i.test(raw)) return raw;
  return `${origin}${raw.startsWith('/') ? '' : '/'}${raw}`;
}

export const anibdProvider: DirectProviderModule = {
  id: 'anibd',
  async watch(anilistId, audio, episode) {
    const targetAudio: 'sub' | 'dub' = audio === 'dub' ? 'dub' : 'sub';
    const groups = await directFetchJson<AnibdServerGroup[]>(`${BASE}/api2.php?epid=${anilistId}`);
    if (!Array.isArray(groups) || !groups.length) {
      throw new Error(`AniBD: no episodes found for AniList ${anilistId}`);
    }

    let providerLink: string | null = null;
    for (const group of groups) {
      if (audioFromServerName(group.server_name) !== targetAudio) continue;
      for (const item of group.server_data ?? []) {
        const raw = item.name ?? item.slug;
        if (raw != null && Number(raw) === episode && item.link) {
          providerLink = item.link;
          break;
        }
      }
      if (providerLink) break;
    }

    if (!providerLink) {
      throw new Error(`AniBD episode ${episode} not found`);
    }

    const servers = await directFetchJson<{ link?: string; server?: string }[]>(
      `${BASE}/apilink.php?data=${encodeURIComponent(providerLink)}`
    );
    const streams: DirectStream[] = [];
    let activeAssigned = false;

    for (const entry of Array.isArray(servers) ? servers : []) {
      const link = entry.link;
      if (!link) continue;
      let origin = `${BASE}/`;
      try {
        const u = new URL(link);
        origin = `${u.protocol}//${u.host}/`;
      } catch {
        // Ignore malformed URL
      }

      try {
        const html = await directFetchText(link, { Referer: origin });
        const hls = extractAnibdVideoUrl(html, origin.replace(/\/$/, ''));
        if (hls) {
          streams.push({
            url: hls,
            type: 'hls',
            server: entry.server || 'AniBD',
            audio: targetAudio,
            referer: origin,
            priority: activeAssigned ? 4 : 5,
            isActive: !activeAssigned,
          });
          activeAssigned = true;
          continue;
        }
      } catch {
        // Fall through to embed entry
      }

      streams.push({
        url: link,
        type: 'embed',
        server: entry.server || 'AniBD',
        audio: targetAudio,
        referer: origin,
        priority: 1,
        isActive: false,
      });
    }

    return streams;
  },
};
