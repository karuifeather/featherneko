import { base64ToBytes, bytesToUtf8 } from '@/utils/direct/crypto';
import { directFetchJson, directFetchText } from '@/utils/direct/http';
import {
  attr,
  buildAnimeTitles,
  expectedEpisodeCount,
  findTopSlugs,
  getPrequelOffset,
  selectSeries,
  stripTags,
} from '@/utils/direct/match';
import { getShowMatch, setShowMatch, showMiss } from '@/utils/direct/showMatchCache';
import { extractMegaPlayDetails, tracksToSubtitles } from '@/utils/direct/megaplay';
import type {
  DirectContext,
  DirectProviderModule,
  DirectStream,
  DirectSubtitle,
} from '@/utils/direct/types';

const BASE = 'https://anikototv.to';
const MAPPER = 'https://mapper.nekostream.site/api/mal';

interface AnikotoSeries {
  slug: string;
  showId: string;
  title: string;
  mode: 'local' | 'offset';
  offset: number;
  score: number;
}

function dataAttr(tag: string, name: string): string {
  const m = tag.match(new RegExp(`data-${name}=["']([^"']*)["']`, 'i'));
  return m?.[1] ?? '';
}

async function search(query: string): Promise<{ slug: string; text: string }[]> {
  const html = await directFetchText(`${BASE}/filter?keyword=${encodeURIComponent(query)}`, {
    Referer: `${BASE}/`,
  });
  const candidates: { slug: string; text: string }[] = [];
  for (const m of html.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/gi)) {
    const tag = m[0].match(/<a\b[^>]*>/i)?.[0] ?? '';
    const classes = attr(tag, 'class').split(/\s+/);
    if (!classes.includes('name') || !classes.includes('d-title')) continue;
    const href = attr(tag, 'href');
    const sm = href.match(/\/watch\/([^/?#"']+)/);
    if (!sm || sm[1] === 'filter' || sm[1] === 'watch') continue;
    const inner = m[0].slice(tag.length);
    candidates.push({ slug: sm[1], text: stripTags(inner) || sm[1].replace(/-/g, ' ') });
  }
  const seen = new Set<string>();
  return candidates.filter((c) => {
    if (seen.has(c.slug)) return false;
    seen.add(c.slug);
    return true;
  });
}

async function fetchShowId(slug: string): Promise<string> {
  const html = await directFetchText(`${BASE}/watch/${slug}`, { Referer: `${BASE}/` });
  const m = html.match(/data-id="(\d+)"/);
  if (!m?.[1]) throw new Error(`AniKoto show ID missing for ${slug}`);
  return m[1];
}

async function fetchEpisodeListHtml(showId: string, slug: string): Promise<string> {
  const data = await directFetchJson<{ result?: string }>(
    `${BASE}/ajax/episode/list/${showId}`,
    { 'X-Requested-With': 'XMLHttpRequest', Referer: `${BASE}/watch/${slug}` }
  );
  return data?.result ?? '';
}

async function scrapeSeries(slug: string): Promise<{ number: number }[]> {
  const showId = await fetchShowId(slug);
  const html = await fetchEpisodeListHtml(showId, slug);
  const seen = new Set<number>();
  const out: { number: number }[] = [];
  for (const m of html.matchAll(/<a\s+[^>]*data-id="[^"]*"[^>]*>/gi)) {
    const num = parseInt(dataAttr(m[0], 'num'), 10);
    if (!Number.isFinite(num) || seen.has(num)) continue;
    seen.add(num);
    out.push({ number: num });
  }
  return out.sort((a, b) => a.number - b.number);
}

async function resolveSeries(anilistId: number, ctx: DirectContext): Promise<AnikotoSeries> {
  const key = `np:anikoto:${anilistId}`;
  const hit = await getShowMatch<AnikotoSeries>(key);
  if (hit) return hit;

  const titles = buildAnimeTitles(ctx.media, ctx.anizip);
  const candidates = await findTopSlugs(titles, search);
  const expected = expectedEpisodeCount(ctx.media, ctx.anizip);
  const offset = await getPrequelOffset(anilistId).catch(() => 0);

  const selected = await selectSeries(
    candidates,
    scrapeSeries,
    expected,
    ctx.media.status,
    offset
  );
  if (!selected) throw await showMiss(key, `AniKoto match not found for AniList ${anilistId}`);

  const showId = await fetchShowId(selected.slug);
  const data: AnikotoSeries = {
    slug: selected.slug,
    showId,
    title: selected.title,
    mode: selected.mode,
    offset,
    score: selected.score,
  };
  await setShowMatch(key, data);
  return data;
}

function splitServers(serverHtml: string, audio: 'sub' | 'dub') {
  const serverItems: { linkId: string; name: string }[] = [];
  const downloadItems: { linkId?: string; url?: string; name: string }[] = [];

  for (const tm of serverHtml.matchAll(/<div class="type" data-type="([^"]+)">([\s\S]*?)<\/ul>\s*<\/div>/gi)) {
    const typeName = tm[1];
    for (const li of tm[2].matchAll(/<li\s+([^>]*data-link-id[^>]*)>([\s\S]*?)<\/li>/gi)) {
      const lm = li[1].match(/data-link-id="([^"]+)"/);
      if (!lm) continue;
      const name = stripTags(li[2]);
      if (typeName === 'dl' || /download|kiwi/i.test(name)) {
        downloadItems.push({ linkId: lm[1], name });
      } else if (typeName === audio) {
        serverItems.push({ linkId: lm[1], name });
      }
    }
  }

  return { serverItems, downloadItems };
}

export const anikotoProvider: DirectProviderModule = {
  id: 'anikoto',
  async watch(anilistId, audio, episode, ctx) {
    if (!ctx) throw new Error('AniKoto requires anime context');
    const series = await resolveSeries(anilistId, ctx);
    const providerEp = series.mode === 'offset' ? episode + series.offset : episode;
    const html = await fetchEpisodeListHtml(series.showId, series.slug);

    let target: { ids: string; mal: string; slug: string; timestamp: string } | null = null;
    for (const m of html.matchAll(/<a\s+[^>]*data-id="[^"]*"[^>]*>/gi)) {
      const tag = m[0];
      if (parseInt(dataAttr(tag, 'num'), 10) === providerEp) {
        target = {
          ids: dataAttr(tag, 'ids'),
          mal: dataAttr(tag, 'mal'),
          slug: dataAttr(tag, 'slug'),
          timestamp: dataAttr(tag, 'timestamp'),
        };
        break;
      }
    }
    if (!target?.ids) throw new Error(`AniKoto episode ${providerEp} not found`);

    const [serverData, mapperData] = await Promise.all([
      directFetchJson<{ result?: string }>(
        `${BASE}/ajax/server/list?servers=${encodeURIComponent(target.ids)}`,
        { 'X-Requested-With': 'XMLHttpRequest', Referer: `${BASE}/` }
      ).catch(() => null),
      target.mal && target.slug && target.timestamp
        ? directFetchJson<Record<string, Record<string, { url?: string }>>>(
            `${MAPPER}/${target.mal}/${target.slug}/${target.timestamp}`,
            { Referer: `${BASE}/` }
          ).catch(() => null)
        : Promise.resolve(null),
    ]);

    const serverHtml = serverData?.result ?? '';
    const audios: ('sub' | 'dub')[] = audio === 'all' ? ['sub', 'dub'] : [audio];
    const streams: DirectStream[] = [];

    for (const aud of audios) {
      const { serverItems } = splitServers(serverHtml, aud);
      if (mapperData && typeof mapperData === 'object') {
        for (const [sKey, sObj] of Object.entries(mapperData)) {
          if (sKey === 'status' || !sObj || typeof sObj !== 'object') continue;
          const url = sObj[aud]?.url;
          if (url) serverItems.push({ linkId: url, name: sKey.replace(/[-_]+$/, '').trim() });
        }
      }

      const seenNames = new Set<string>();
      for (const item of serverItems) {
        if (seenNames.has(item.name)) continue;
        seenNames.add(item.name);

        let embedUrl: string | undefined;
        if (item.linkId.startsWith('http')) {
          embedUrl = item.linkId;
        } else {
          const res = await directFetchJson<{ result?: { url?: string } }>(
            `${BASE}/ajax/server?get=${encodeURIComponent(item.linkId)}`,
            { 'X-Requested-With': 'XMLHttpRequest', Referer: `${BASE}/` }
          ).catch(() => null);
          embedUrl = res?.result?.url;
        }
        if (!embedUrl) continue;

        const hlsUrls: string[] = [];
        if (embedUrl.includes('#aHR0c')) {
          try {
            const decoded = bytesToUtf8(base64ToBytes(embedUrl.split('#', 2)[1]));
            if (decoded.includes('.m3u8')) hlsUrls.push(decoded);
          } catch {
            // Ignore malformed fragment
          }
        }

        const extracted = await extractMegaPlayDetails(embedUrl);
        const itemSubs: DirectSubtitle[] = [];
        if (extracted) {
          for (const src of extracted.sources) {
            if (!hlsUrls.includes(src.url)) hlsUrls.push(src.url);
          }
          itemSubs.push(...tracksToSubtitles(extracted.tracks, extracted.origin));
        }

        let referer = `${BASE}/`;
        try {
          const u = new URL(embedUrl);
          referer = extracted?.origin ? `${extracted.origin}/` : `${u.protocol}//${u.host}/`;
        } catch {
          // Ignore malformed URL
        }

        for (const hlsUrl of hlsUrls) {
          streams.push({
            url: hlsUrl,
            type: 'hls',
            server: item.name,
            audio: aud,
            embed: embedUrl,
            referer,
            subtitles: itemSubs,
            priority: streams.length === 0 ? 5 : 4,
            isActive: streams.length === 0,
          });
        }
      }
    }

    return streams;
  },
};
