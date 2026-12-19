import { base64ToBytes, bytesToUtf8 } from '@/utils/direct/crypto';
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

const BASE = 'https://www.animegg.org';

interface AnimeggEpisode {
  number: number;
  title: string;
  epSlug: string;
  hasSub: boolean;
  hasDub: boolean;
}

interface AnimeggSeries {
  slug: string;
  title: string;
  mode: 'local' | 'offset';
  offset: number;
  score: number;
}

async function search(query: string): Promise<{ slug: string; text: string }[]> {
  const html = await directFetchText(`${BASE}/search/?q=${encodeURIComponent(query)}`);
  const results: { slug: string; text: string }[] = [];
  const regex = /<a\b[^>]*class=["'][^"']*\bmse\b[^"']*["'][^>]*>[\s\S]*?<\/a>/gi;
  let m: RegExpExecArray | null;

  while ((m = regex.exec(html)) !== null) {
    const tag = m[0].match(/<a\b[^>]*>/i)?.[0] ?? '';
    const href = attr(tag, 'href');
    const sm = href.match(/^\/series\/([^/?#]+)/);
    if (!sm) continue;
    const strong = m[0].match(/<strong[^>]*>([\s\S]*?)<\/strong>/i);
    const text = strong ? stripTags(strong[1]) : sm[1].replace(/-/g, ' ');
    results.push({ slug: sm[1], text });
  }
  return results;
}

async function searchFn(query: string): Promise<{ slug: string; text: string }[]> {
  const r1 = await search(query);
  const first = (query.split(/\s+/)[0] ?? '').replace(/[^a-zA-Z0-9]/g, '');
  if (first.length >= 4 && first.toLowerCase() !== query.toLowerCase()) {
    const r2 = await search(first).catch(() => []);
    const seen = new Set(r1.map((r) => r.slug));
    for (const r of r2) {
      if (!seen.has(r.slug)) r1.push(r);
    }
  }
  return r1;
}

async function scrapeSeries(slug: string): Promise<AnimeggEpisode[]> {
  const html = await directFetchText(`${BASE}/series/${slug}`);
  const episodes: AnimeggEpisode[] = [];
  for (const m of html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
    const block = m[1];
    if (!/\banm_det_pop\b/.test(block)) continue;
    const link = block.match(/<a\b[^>]*class=["'][^"']*anm_det_pop[^"']*["'][^>]*>/i)?.[0] ?? '';
    const href = attr(link, 'href').replace(/#.*$/, '').replace(/^\//, '');
    const strong = block.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i);
    const strongText = strong ? stripTags(strong[1]) : '';
    const numM = strongText.match(/(\d+)-\d+\s*$/) ?? strongText.match(/(\d+)\s*$/);
    if (!numM || !href) continue;
    const num = parseInt(numM[1], 10);
    const titleM = block.match(/<i\b[^>]*class=["'][^"']*anititle[^"']*["'][^>]*>([\s\S]*?)<\/i>/i);
    episodes.push({
      number: num,
      title: titleM ? stripTags(titleM[1]) : strongText,
      epSlug: href,
      hasSub: /\bbtn-subbed\b/.test(block),
      hasDub: /\bbtn-dubbed\b/.test(block),
    });
  }
  const seen = new Set<number>();
  return episodes
    .sort((a, b) => a.number - b.number)
    .filter((e) => {
      if (seen.has(e.number)) return false;
      seen.add(e.number);
      return true;
    });
}

async function scrapeEmbed(embedId: string): Promise<{ quality: string; url: string }[]> {
  const html = await directFetchText(`${BASE}/embed/${embedId}`, { Referer: BASE });
  const m = html.match(/var\s+videoSources\s*=\s*(\[[\s\S]*?\]);/);
  if (!m) return [];
  try {
    const asJson = m[1]
      .replace(/([{,]\s*)([a-zA-Z_][a-zA-Z0-9_]*)\s*:/g, '$1"$2":')
      .replace(/:\s*'([^']*)'/g, ': "$1"');
    const parsed = JSON.parse(asJson) as { file?: string; label?: string; bk?: string }[];
    const out: { quality: string; url: string }[] = [];
    for (const s of parsed) {
      if (!s || typeof s !== 'object') continue;
      let file = s.file || '';
      if (!file && s.bk) {
        try {
          file = decodeURIComponent(bytesToUtf8(base64ToBytes(s.bk)));
        } catch {
          // Ignore bad backup
        }
      }
      const url = file.startsWith('http') ? file : file ? `${BASE}${file}` : '';
      if (url) out.push({ quality: s.label || 'default', url: decodeEntities(url) });
    }
    return out;
  } catch {
    return [];
  }
}

async function resolveSeries(anilistId: number, ctx: DirectContext): Promise<AnimeggSeries> {
  const key = `np:animegg:${anilistId}`;
  const hit = await getShowMatch<AnimeggSeries>(key);
  if (hit) return hit;

  const titles = buildAnimeTitles(ctx.media, ctx.anizip);
  const candidates = await findTopSlugs(titles, searchFn);
  const expected = expectedEpisodeCount(ctx.media, ctx.anizip);
  const offset = await getPrequelOffset(anilistId).catch(() => 0);
  const isMovie = String(ctx.media.format ?? '').toUpperCase() === 'MOVIE' || expected === 1;

  const selected = await selectSeries(
    candidates,
    scrapeSeries,
    expected,
    ctx.media.status,
    offset,
    isMovie ? 0.9 : 0.65
  );
  if (!selected) throw await showMiss(key, `AnimeGG match not found for AniList ${anilistId}`);

  const data: AnimeggSeries = {
    slug: selected.slug,
    title: selected.title,
    mode: selected.mode,
    offset,
    score: selected.score,
  };
  await setShowMatch(key, data);
  return data;
}

export const animeggProvider: DirectProviderModule = {
  id: 'animegg',
  async watch(anilistId, audio, episode, ctx) {
    if (!ctx) throw new Error('AnimeGG requires anime context');
    const series = await resolveSeries(anilistId, ctx);
    const providerEp = series.mode === 'offset' ? episode + series.offset : episode;
    const episodes = await scrapeSeries(series.slug);
    const found = episodes.find((e) => e.number === providerEp);
    if (!found) throw new Error(`AnimeGG episode ${providerEp} not found`);

    const html = await directFetchText(`${BASE}/${found.epSlug}`, { Referer: BASE });
    const tabs: { embedId: string; embedUrl: string; server: string; aud: 'sub' | 'dub' }[] = [];
    for (const m of html.matchAll(/<a\b[^>]*data-toggle=["']tab["'][^>]*>/gi)) {
      const tag = m[0];
      const embedId = attr(tag, 'data-id');
      if (!embedId) continue;
      const version = attr(tag, 'data-version') || 'subbed';
      const aud: 'sub' | 'dub' = version.startsWith('dub') ? 'dub' : 'sub';
      if (audio === 'all' || aud === audio) {
        tabs.push({
          embedId,
          embedUrl: `${BASE}/embed/${embedId}`,
          server: attr(tag, 'data-mirror') || 'AnimeGG',
          aud,
        });
      }
    }

    const batches = await Promise.all(
      tabs.map(async (tab, i) => {
        const sources = await scrapeEmbed(tab.embedId).catch(() => []);
        const streams: DirectStream[] = sources.map((s, j) => ({
          url: s.url,
          type: s.url.includes('.m3u8') ? 'hls' : 'mp4',
          quality: s.quality,
          audio: tab.aud,
          server: tab.server,
          embed: tab.embedUrl,
          referer: `${BASE}/`,
          priority: tabs.length - i,
          isActive: i === 0 && j === 0,
        }));
        return streams;
      })
    );

    return batches.flat();
  },
};
