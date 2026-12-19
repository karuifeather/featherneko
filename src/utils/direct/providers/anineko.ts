import { directFetchText } from '@/utils/direct/http';
import {
  attr,
  buildAnimeTitles,
  decodeEntities,
  expectedEpisodeCount,
  findTopSlugs,
  getPrequelOffset,
  selectSeries,
  stripTags,
} from '@/utils/direct/match';
import { getShowMatch, setShowMatch, showMiss } from '@/utils/direct/showMatchCache';
import type { DirectContext, DirectProviderModule, DirectStream } from '@/utils/direct/types';

const BASE = 'https://anineko.to';

interface AninekoEpisode {
  number: number;
  title: string;
  epSlug: string;
  hasSub: boolean;
  hasDub: boolean;
}

interface AninekoSeries {
  slug: string;
  title: string;
  mode: 'local' | 'offset';
  offset: number;
  score: number;
}

const HLS_PATTERNS = [
  /const\s+src\s*=\s*["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/i,
  /file\s*:\s*["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/i,
  /["'](https?:\/\/[^"']+\/master\.m3u8[^"']*)["']/i,
  /["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/i,
];

export async function searchAnineko(query: string): Promise<{ slug: string; text: string }[]> {
  const html = await directFetchText(`${BASE}/browser?keyword=${encodeURIComponent(query)}`);
  const results: { slug: string; text: string }[] = [];
  const regex = /<a\b[^>]*class=["'][^"']*nv-anime-thumb[^"']*["'][^>]*>[\s\S]*?<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(html)) !== null) {
    const tag = m[0].match(/<a\b[^>]*>/i)?.[0] ?? '';
    const href = attr(tag, 'href');
    const sm = href.match(/\/watch\/([^/?#]+)/);
    if (!sm) continue;
    const tm = m[0].match(/<(?:h3|[^>]+class=["'][^"']*nv-anime-title[^"']*["'][^>]*)>([\s\S]*?)<\/(?:h3|[^>]+)>/i);
    const text = tm ? stripTags(tm[1]) : sm[1].replace(/-/g, ' ');
    results.push({ slug: sm[1], text });
  }
  return results;
}

async function scrapeSeries(slug: string): Promise<AninekoEpisode[]> {
  const html = await directFetchText(`${BASE}/watch/${slug}`);
  const episodes: AninekoEpisode[] = [];
  const itemRegex = /<article\b[^>]*class=["'][^"']*nv-info-episode-item[^"']*["'][^>]*>([\s\S]*?)<\/article>/gi;
  let m: RegExpExecArray | null;

  while ((m = itemRegex.exec(html)) !== null) {
    const block = m[1];
    const linkTag = block.match(/<a\b[^>]*class=["'][^"']*nv-info-episode-main[^"']*["'][^>]*>/i)?.[0] ?? '';
    const href = attr(linkTag, 'href');
    const nm = href.match(/\/ep-(\d+)/);
    if (!nm) continue;
    const num = parseInt(nm[1], 10);
    const tm = block.match(/<a\b[^>]*class=["'][^"']*nv-info-episode-main[^"']*["'][^>]*>[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/i);
    const title = tm ? stripTags(tm[1]) : '';
    const badges = [...block.matchAll(/<span\b[^>]*>([\s\S]*?)<\/span>/gi)].map((b) =>
      stripTags(b[1]).toLowerCase()
    );
    episodes.push({
      number: num,
      title: title || `Episode ${num}`,
      epSlug: `ep-${num}`,
      hasSub: badges.includes('sub'),
      hasDub: badges.includes('dub'),
    });
  }

  episodes.sort((a, b) => a.number - b.number);
  const seen = new Set<number>();
  return episodes.filter((e) => {
    if (seen.has(e.number)) return false;
    seen.add(e.number);
    return true;
  });
}

async function extractHls(embedUrl: string): Promise<string | null> {
  try {
    const html = await directFetchText(embedUrl, { Referer: `${BASE}/` });
    for (const pat of HLS_PATTERNS) {
      const m = html.match(pat);
      if (m?.[1]) return decodeEntities(m[1]);
    }
  } catch {
    // Ignore single embed failure
  }
  return null;
}

async function resolveSeries(anilistId: number, ctx: DirectContext): Promise<AninekoSeries> {
  const key = `np:anineko:${anilistId}`;
  const hit = await getShowMatch<AninekoSeries>(key);
  if (hit) return hit;

  const titles = buildAnimeTitles(ctx.media, ctx.anizip);
  const candidates = await findTopSlugs(titles, searchAnineko);
  const expected = expectedEpisodeCount(ctx.media, ctx.anizip);
  const offset = await getPrequelOffset(anilistId).catch(() => 0);

  const selected = await selectSeries(
    candidates,
    scrapeSeries,
    expected,
    ctx.media.status,
    offset
  );
  if (!selected) {
    throw await showMiss(key, `AniNeko match not found for AniList ${anilistId}`);
  }
  const data: AninekoSeries = {
    slug: selected.slug,
    title: selected.title,
    mode: selected.mode,
    offset,
    score: selected.score,
  };
  await setShowMatch(key, data);
  return data;
}

export const aninekoProvider: DirectProviderModule = {
  id: 'anineko',
  async watch(anilistId, audio, episode, ctx) {
    if (!ctx) throw new Error('AniNeko requires anime context');
    const series = await resolveSeries(anilistId, ctx);
    const providerEp = series.mode === 'offset' ? episode + series.offset : episode;
    const epSlug = `ep-${providerEp}`;
    const html = await directFetchText(`${BASE}/watch/${series.slug}/${epSlug}`, {
      Referer: `${BASE}/watch/${series.slug}`,
    });

    const byAudio: Record<'sub' | 'dub', string[]> = { sub: [], dub: [] };
    const panelRegex =
      /<div\b[^>]*class=["'][^"']*nv-server-grid[^"']*["'][^>]*data-id=["']([^"']+)["'][^>]*>([\s\S]*?)(?=<div\b[^>]*class=["'][^"']*nv-server-grid|$)/gi;
    let pm: RegExpExecArray | null;
    while ((pm = panelRegex.exec(html)) !== null) {
      const aud: 'sub' | 'dub' = pm[1].toLowerCase().includes('dub') ? 'dub' : 'sub';
      for (const bm of pm[2].matchAll(/data-video=["']([^"']+)["']/gi)) {
        byAudio[aud].push(decodeEntities(bm[1]));
      }
    }

    const audios: ('sub' | 'dub')[] = audio === 'all' ? ['sub', 'dub'] : [audio];
    const streams: DirectStream[] = [];
    for (const aud of audios) {
      const embeds = byAudio[aud];
      const resolved = await Promise.all(
        embeds.map(async (embed, i) => {
          const hls = await extractHls(embed);
          let origin = `${BASE}/`;
          try {
            const u = new URL(embed);
            origin = `${u.protocol}//${u.host}/`;
          } catch {
            // Keep default origin
          }
          return {
            url: hls || embed,
            type: hls ? ('hls' as const) : ('embed' as const),
            embed,
            audio: aud,
            server: 'AniNeko',
            priority: embeds.length - i,
            referer: origin,
            isActive: i === 0,
          };
        })
      );
      streams.push(...resolved);
    }
    return streams;
  },
};
