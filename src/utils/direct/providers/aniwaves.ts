import { directFetchJson, directFetchText, directHeadOk } from '@/utils/direct/http';
import {
  attr,
  buildAnimeTitles,
  decodeEntities,
  diceCoeff,
  expectedEpisodeCount,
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

const BASE = 'https://aniwaves.ru';

interface AniWavesCandidate {
  slug: string;
  siteId: number;
  title: string;
  japanese?: string;
  type?: string;
  year?: number | null;
  availableEpisodes?: number;
}

interface AniWavesSeries {
  siteId: number;
  slug: string;
  title: string;
  score: number;
}

interface AniWavesEpisode {
  number: number;
  sourceNumber: string;
  hasSub: boolean;
  hasDub: boolean;
}

function formatName(val: unknown): string {
  const s = String(val ?? '').toUpperCase();
  if (s.includes('SPECIAL')) return 'special';
  if (s === 'TV' || s === 'TV_SHORT') return 'tv';
  if (s === 'MOVIE') return 'movie';
  if (s === 'OVA') return 'ova';
  if (s === 'ONA') return 'ona';
  return '';
}

function buildQueries(titles: string[]): string[] {
  const out = new Set<string>();
  for (const raw of titles.slice(0, 8)) {
    const t = raw.replace(/\s+/g, ' ').trim();
    if (!t) continue;
    if (t.length >= 3) out.add(t);
    const plain = t.replace(/[^\w]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (plain.length >= 3) out.add(plain);
    const words = plain.split(' ').filter(Boolean);
    if (words.length > 4) out.add(words.slice(0, 4).join(' '));
  }
  return [...out].slice(0, 14);
}

async function ajax(path: string, referer: string): Promise<unknown> {
  const raw = await directFetchText(`${BASE}${path}`, {
    Accept: 'application/json, text/javascript, */*; q=0.01',
    'X-Requested-With': 'XMLHttpRequest',
    Referer: referer,
  });
  const data = JSON.parse(raw) as { status?: number; result?: unknown; message?: string };
  if (Number(data?.status) !== 200) {
    throw new Error(data?.message || `AniWaves AJAX failed: ${path}`);
  }
  return data.result;
}

async function search(query: string): Promise<AniWavesCandidate[]> {
  const html = await directFetchText(`${BASE}/filter?keyword=${encodeURIComponent(query)}`, {
    Referer: `${BASE}/`,
  });
  const found = new Map<string, AniWavesCandidate>();
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const cls = attr(m[1], 'class');
    if (!/\bname\b/.test(cls) || !/\bd-title\b/.test(cls)) continue;
    const href = attr(m[1], 'href');
    const sm = href.match(/^\/watch\/([a-z0-9-]+)$/i);
    if (!sm || found.has(sm[1])) continue;
    const siteId = parseInt(sm[1].match(/-(\d+)$/)?.[1] ?? '0', 10);
    const title = stripTags(m[2]);
    if (!siteId || !title) continue;
    found.set(sm[1], { slug: sm[1], siteId, title, japanese: attr(m[1], 'data-jp') });
  }
  return [...found.values()];
}

function detailField(html: string, label: string): string {
  const m = html.match(new RegExp(`<div>\\s*${label}:\\s*<span[^>]*>([\\s\\S]*?)</span>`, 'i'));
  return m ? stripTags(m[1]) : '';
}

async function fetchDetail(cand: AniWavesCandidate): Promise<AniWavesCandidate> {
  const html = await directFetchText(`${BASE}/watch/${cand.slug}`, { Referer: `${BASE}/` });
  const aired = detailField(html, 'Date aired') || detailField(html, 'Premiered');
  const yr = aired.match(/\d{4}/)?.[0];
  const epNums = (detailField(html, 'Episodes').match(/\d+/g) ?? []).map(Number);
  return {
    ...cand,
    type: formatName(detailField(html, 'Type')),
    year: yr ? parseInt(yr, 10) : null,
    availableEpisodes: epNums[0] ?? 0,
  };
}

function candTitleScore(titles: string[], c: AniWavesCandidate): number {
  let best = 0;
  for (const t of titles) {
    for (const v of [c.title, c.japanese, c.slug.replace(/-/g, ' ')]) {
      if (v) best = Math.max(best, diceCoeff(t, v));
    }
  }
  return best;
}

async function resolveSeries(anilistId: number, ctx: DirectContext): Promise<AniWavesSeries> {
  const key = `np:aniwaves:${anilistId}`;
  const hit = await getShowMatch<AniWavesSeries>(key);
  if (hit) return hit;

  const titles = buildAnimeTitles(ctx.media, ctx.anizip);
  const expected = expectedEpisodeCount(ctx.media, ctx.anizip);
  const discovered = new Map<string, AniWavesCandidate>();

  const batches = await Promise.all(
    buildQueries(titles).map((q) => search(q).catch(() => [] as AniWavesCandidate[]))
  );
  for (const batch of batches) {
    for (const c of batch) {
      if (!discovered.has(c.slug)) discovered.set(c.slug, c);
    }
  }

  const shortlist = [...discovered.values()]
    .map((c) => ({ c, s: candTitleScore(titles, c) }))
    .filter((x) => x.s >= 0.5)
    .sort((a, b) => b.s - a.s)
    .slice(0, 10);

  const details = (
    await Promise.all(shortlist.map((x) => fetchDetail(x.c).catch(() => null)))
  ).filter((d): d is AniWavesCandidate => d !== null);

  const expType = formatName(ctx.media.format);
  const expYear = ctx.media.startDate?.year || ctx.media.seasonYear || null;

  const valid = details
    .map((d) => {
      const ts = candTitleScore(titles, d);
      if (ts < 0.68) return null;
      if (expType && d.type && expType !== d.type) return null;
      if (expYear && d.year && expYear !== d.year) return null;
      const avail = d.availableEpisodes ?? 0;
      const cov = !expected || expected < 6 ? 1 : Math.min(1, avail / Math.ceil(expected * 0.8));
      if (expected && expected >= 6 && cov < 0.8) return null;
      const score =
        ts * 0.72 +
        (expType && d.type === expType ? 0.14 : 0.07) +
        (expYear && d.year === expYear ? 0.1 : 0.04) +
        cov * 0.04;
      return { siteId: d.siteId, slug: d.slug, title: d.title, score };
    })
    .filter((v): v is AniWavesSeries => v !== null)
    .sort((a, b) => b.score - a.score);

  const selected = valid[0];
  if (!selected || selected.score < 0.82) {
    throw await showMiss(key, `AniWaves match not confident for AniList ${anilistId}`);
  }
  await setShowMatch(key, selected);
  return selected;
}

type ResolvedEmbed = { url: string; type: 'hls' | 'mp4'; quality?: string; subtitles?: DirectSubtitle[] };

async function resolveEmbed(embedUrl: string): Promise<ResolvedEmbed[]> {
  if (/play\.echovideo\.ru\/embed-[01]\//i.test(embedUrl)) {
    const u = new URL(embedUrl);
    const m = u.pathname.match(/^\/(embed-[01])\/([^/]+)$/i);
    if (!m) return [];
    const data = await directFetchJson<{
      sources?: ({ file?: string; url?: string } | string)[] | string;
      tracks?: { file?: string; label?: string; kind?: string; default?: boolean }[];
    }>(
      `${u.protocol}//${u.host}/${m[1]}/getSources?id=${encodeURIComponent(m[2])}`,
      { Referer: embedUrl, 'X-Requested-With': 'XMLHttpRequest' }
    );
    const raw = data?.sources;
    const items = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return items
      .map((item) => (typeof item === 'string' ? item : item?.file || item?.url))
      .filter((f): f is string => Boolean(f))
      .map((f) => ({
        url: decodeEntities(f),
        type: 'hls' as const,
        subtitles: tracksToSubtitles(data?.tracks, u.origin),
      }));
  }

  if (/play\.echovideo\.ru\/embed-20\//i.test(embedUrl)) {
    const u = new URL(embedUrl);
    const m = u.pathname.match(/^\/embed-20\/([^/]+)$/i);
    if (!m) return [];
    const data = await directFetchJson<{ sources?: Record<string, string | string[]> }>(
      `${u.protocol}//${u.host}/embed-20/getSources?id=${encodeURIComponent(m[1])}`,
      { Referer: embedUrl, 'X-Requested-With': 'XMLHttpRequest' }
    );
    const out: { url: string; type: 'mp4'; quality: string }[] = [];
    for (const [quality, urls] of Object.entries(data?.sources ?? {})) {
      for (const item of Array.isArray(urls) ? urls : [urls]) {
        if (typeof item === 'string' && item) {
          out.push({ url: decodeEntities(item), type: 'mp4', quality });
        }
      }
    }
    const origin = `${u.protocol}//${u.host}/`;
    const checked = await Promise.all(
      out.map(async (s) => ((await directHeadOk(s.url, { Referer: origin })) ? s : null))
    );
    const valid = checked.filter((s): s is NonNullable<typeof s> => s !== null);
    return valid.length ? valid : out;
  }

  if (/megaplay\.[^/]+\/stream\//i.test(embedUrl)) {
    const mp = await extractMegaPlayDetails(embedUrl);
    return mp
      ? mp.sources.map((s) => ({
          url: s.url,
          type: 'hls' as const,
          subtitles: tracksToSubtitles(mp.tracks, mp.origin),
        }))
      : [];
  }

  return [];
}

export const aniwavesProvider: DirectProviderModule = {
  id: 'aniwaves',
  async watch(anilistId, audio, episode, ctx) {
    if (!ctx) throw new Error('AniWaves requires anime context');
    const series = await resolveSeries(anilistId, ctx);
    const epHtml = String(
      (await ajax(`/ajax/episode/list/${series.siteId}?vrf=`, `${BASE}/watch/${series.slug}`)) ?? ''
    );
    const episodes: AniWavesEpisode[] = [];
    for (const m of epHtml.matchAll(/<a\b([^>]*)>[\s\S]*?<\/a>/gi)) {
      const num = parseInt(attr(m[1], 'data-num') || '0', 10);
      if (num < 1 || !attr(m[1], 'data-ids')) continue;
      episodes.push({
        number: num,
        sourceNumber: attr(m[1], 'data-slug') || String(num),
        hasSub: attr(m[1], 'data-sub') === '1',
        hasDub: attr(m[1], 'data-dub') === '1',
      });
    }

    const audios: ('sub' | 'dub')[] = audio === 'all' ? ['sub', 'dub'] : [audio];
    const ep = episodes.find((e) => e.number === episode);
    if (!ep || !audios.some((a) => (a === 'sub' ? ep.hasSub : ep.hasDub))) {
      throw new Error(`AniWaves ${audio} episode ${episode} not found`);
    }

    const referer = `${BASE}/watch/${series.slug}/ep-${ep.sourceNumber}`;
    const srvHtml = String(
      (await ajax(
        `/ajax/server/list?servers=${encodeURIComponent(String(series.siteId))}&eps=${encodeURIComponent(ep.sourceNumber)}`,
        referer
      )) ?? ''
    );

    const markers: { pos: number; audio: 'sub' | 'dub' }[] = [];
    for (const m of srvHtml.matchAll(/<div\b([^>]*)>/gi)) {
      const dt = attr(m[1], 'data-type').toLowerCase();
      if (dt === 'sub' || dt === 'dub') markers.push({ pos: m.index ?? 0, audio: dt });
    }
    const servers: { audio: 'sub' | 'dub'; linkId: string; server: string }[] = [];
    markers.forEach((mk, idx) => {
      const end = idx + 1 < markers.length ? markers[idx + 1].pos : srvHtml.length;
      for (const li of srvHtml.slice(mk.pos, end).matchAll(/<li\b([^>]*)>([\s\S]*?)<\/li>/gi)) {
        const linkId = attr(li[1], 'data-link-id');
        if (linkId && audios.includes(mk.audio)) {
          servers.push({ audio: mk.audio, linkId, server: stripTags(li[2]) || 'AniWaves' });
        }
      }
    });

    const streams: DirectStream[] = [];
    await Promise.all(
      servers.map(async (srv) => {
        try {
          const src = (await ajax(
            `/ajax/sources?id=${encodeURIComponent(srv.linkId)}&asi=0&autoPlay=0`,
            referer
          )) as { url?: string } | null;
          const embedUrl = src?.url;
          if (!embedUrl) return;
          let srcReferer = referer;
          try {
            const u = new URL(embedUrl);
            srcReferer = `${u.protocol}//${u.host}/`;
          } catch {
            // Keep watch referer
          }
          const direct = await resolveEmbed(embedUrl).catch(() => []);
          for (const d of direct) {
            streams.push({
              url: d.url,
              type: d.type,
              quality: d.quality,
              server: srv.server,
              audio: srv.audio,
              referer: srcReferer,
              embed: embedUrl,
              subtitles: d.subtitles,
              priority: streams.length === 0 ? 5 : 4,
              isActive: streams.length === 0,
            });
          }
        } catch {
          // Ignore failing server
        }
      })
    );

    if (!streams.length) throw new Error(`AniWaves sources unavailable for episode ${episode}`);
    return streams;
  },
};
