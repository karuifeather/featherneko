import { directFetchText, directRequestFull } from '@/utils/direct/http';
import {
  buildAnimeTitles,
  decodeEntities,
  diceCoeff,
  expectedEpisodeCount,
  getPrequelOffset,
} from '@/utils/direct/match';
import { getShowMatch, setShowMatch, showMiss } from '@/utils/direct/showMatchCache';
import type {
  DirectContext,
  DirectProviderModule,
  DirectStream,
  DirectSubtitle,
} from '@/utils/direct/types';

const BASE = 'https://anizone.to';

interface AniZoneItem {
  slug?: string;
  main_title?: string;
  title_list?: Record<string, string> | string[];
  type?: string;
  start_year?: number | string;
  episode_count?: number | string;
  duration?: string;
  videos_count?: number | string;
  url?: string;
}

interface AniZoneSeries {
  slug: string;
  title: string;
  score: number;
}

function normalizeUrl(val: unknown): string {
  return String(val ?? '').replace(/\\+\//g, '/');
}

function decodeJsonArg(raw: string | undefined): unknown {
  if (!raw) return null;
  const marker = '\x01U\x01';
  const unescaped = raw
    .replace(/\\\\u([0-9a-fA-F]{4})/g, (_m, hex) => marker + hex)
    .replace(/\\u([0-9a-fA-F]{4})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(new RegExp(marker, 'g'), '\\u');
  try {
    return JSON.parse(unescaped);
  } catch {
    return null;
  }
}

function jsonArgument(html: string, name: string): unknown {
  const re = new RegExp(`${name}\\s*:\\s*JSON\\.parse\\('((?:[^'\\\\]|\\\\.)*)'\\)`, 'is');
  const m = html.match(re);
  return decodeJsonArg(m?.[1]);
}

function pickTitle(titles: Record<string, string> | string[] | undefined): string {
  if (Array.isArray(titles)) return titles.find(Boolean) ?? '';
  if (!titles || typeof titles !== 'object') return '';
  for (const k of ['1', '5', '8']) {
    if (titles[k]) return titles[k];
  }
  return Object.values(titles).find(Boolean) ?? '';
}

function formatName(val: unknown): string {
  const t = String(val ?? '').toLowerCase();
  if (t.includes('special')) return 'special';
  if (t.includes('movie')) return 'movie';
  if (t.includes('ova')) return 'ova';
  if (t.includes('web') || t.includes('ona')) return 'ona';
  if (t.includes('tv')) return 'tv';
  return '';
}

function expectedFormat(val: unknown): string {
  const map: Record<string, string> = {
    TV: 'tv',
    TV_SHORT: 'tv',
    MOVIE: 'movie',
    OVA: 'ova',
    ONA: 'ona',
    SPECIAL: 'special',
  };
  return map[String(val ?? '').toUpperCase()] ?? '';
}

function buildQueries(titles: string[]): string[] {
  const out: string[] = [];
  const add = (v: string) => {
    if (v.length >= 3 && !out.includes(v)) out.push(v);
  };
  for (const raw of titles.slice(0, 8)) {
    const title = raw.replace(/\s+/g, ' ').trim();
    if (!title) continue;
    add(title);
    const plain = title.replace(/[\W_]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (plain.length >= 3) add(plain);
    const words = plain.split(' ');
    if (words.length > 4) add(words.slice(0, 4).join(' '));
  }
  return out.slice(0, 8);
}

async function resolveSeries(anilistId: number, ctx: DirectContext): Promise<AniZoneSeries> {
  const key = `np:anizone:${anilistId}`;
  const hit = await getShowMatch<AniZoneSeries>(key);
  if (hit) return hit;

  const titles = buildAnimeTitles(ctx.media, ctx.anizip);
  const expected = expectedEpisodeCount(ctx.media, ctx.anizip);
  const discovered = new Map<string, { slug: string; title: string; titles: string[]; type: string; year: number | null; episodeCount: number }>();

  const batches = await Promise.all(
    buildQueries(titles).map((q) =>
      directFetchText(`${BASE}/anime?search=${encodeURIComponent(q)}`, { Referer: `${BASE}/` })
        .then((html) => {
          const items = jsonArgument(html, 'items');
          return Array.isArray(items) ? (items as AniZoneItem[]) : [];
        })
        .catch(() => [] as AniZoneItem[])
    )
  );

  for (const items of batches) {
    for (const item of items) {
      const slug = String(item.slug ?? '');
      if (!/^[a-z0-9-]+$/i.test(slug) || discovered.has(slug)) continue;
      const title = pickTitle(item.title_list) || item.main_title || '';
      if (!title) continue;
      const tlVals = Array.isArray(item.title_list)
        ? item.title_list
        : item.title_list
          ? Object.values(item.title_list)
          : [];
      const allTitles = [...new Set([item.main_title, ...tlVals].filter((v): v is string => Boolean(v)))];
      const epRaw = Number(item.episode_count);
      const yrRaw = Number(item.start_year);
      discovered.set(slug, {
        slug,
        title,
        titles: allTitles,
        type: formatName(item.type),
        year: Number.isFinite(yrRaw) && yrRaw > 0 ? yrRaw : null,
        episodeCount: Number.isFinite(epRaw) && epRaw > 0 ? epRaw : 0,
      });
    }
  }

  const fmt = expectedFormat(ctx.media.format);
  const year = ctx.media.startDate?.year || ctx.media.seasonYear || null;

  const valid = [...discovered.values()]
    .map((c) => {
      let titleScore = 0;
      for (const t of titles) {
        for (const v of c.titles) titleScore = Math.max(titleScore, diceCoeff(t, v));
      }
      if (titleScore < 0.68) return null;
      if (fmt && c.type && fmt !== c.type) return null;
      if (year && c.year && year !== c.year) return null;
      const cov = !expected || expected < 6 ? 1 : Math.min(1, c.episodeCount / Math.ceil(expected * 0.8));
      if (expected && expected >= 6 && cov < 0.8) return null;
      const score =
        titleScore * 0.72 +
        (fmt && c.type === fmt ? 0.14 : 0.07) +
        (year && c.year === year ? 0.1 : 0.04) +
        cov * 0.04;
      return { slug: c.slug, title: c.title, score };
    })
    .filter((v): v is AniZoneSeries => v !== null)
    .sort((a, b) => b.score - a.score);

  const selected = valid[0];
  if (!selected || selected.score < 0.82) {
    throw await showMiss(key, `AniZone match not confident for AniList ${anilistId}`);
  }
  await setShowMatch(key, selected);
  return selected;
}

function mergeCookies(jar: Record<string, string>, setCookies: string[]): Record<string, string> {
  const next = { ...jar };
  for (const val of setCookies) {
    const m = val.match(/^\s*([^=;\s]+)=([^;]*)/);
    if (m) next[m[1]] = m[2];
  }
  return next;
}

function parseEpisodeNumber(item: AniZoneItem): number | null {
  const direct = Number(item.slug);
  if (Number.isFinite(direct) && direct > 0) return Math.floor(direct);
  const m = normalizeUrl(item.url).match(/\/(\d+)\/?$/);
  return m ? parseInt(m[1], 10) : null;
}

async function scrapeEpisodes(slug: string, limit: number | null): Promise<{ number: number; hasSub: boolean }[]> {
  const initial = await directRequestFull(`${BASE}/anime/${slug}`, {
    headers: { Referer: `${BASE}/` },
  });
  if (initial.status !== 200) throw new Error(`AniZone HTTP ${initial.status}`);
  const html = initial.text;

  let items = (jsonArgument(html, 'items') as AniZoneItem[] | null) ?? [];
  let snapshot = '';
  for (const m of html.matchAll(/wire:snapshot="([^"]*)"/gi)) {
    if (m[1].includes('pages.anime-detail')) {
      snapshot = decodeEntities(m[1]);
      break;
    }
  }
  let cursor = html.match(/nextCursor:\s*'([^']+)'/i)?.[1] ?? null;
  let hasMore = /hasMore:\s*true/i.test(html);
  const csrf = html.match(/csrf-token"\s+content="([^"]+)"/i)?.[1] ?? '';
  let cookies = mergeCookies({}, initial.setCookies);

  let pages = 1;
  while (hasMore && cursor && snapshot && csrf && (!limit || items.length < limit) && pages < 20) {
    const cookieHeader = Object.entries(cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    const res = await directRequestFull(`${BASE}/livewire/update`, {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/plain, */*',
        'X-Livewire': '',
        'X-CSRF-TOKEN': csrf,
        'X-Requested-With': 'XMLHttpRequest',
        Origin: BASE,
        Referer: `${BASE}/anime/${slug}`,
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      jsonBody: {
        components: [
          { snapshot, updates: {}, calls: [{ path: '', method: 'loadPage', params: [cursor] }] },
        ],
      },
    });
    if (res.status !== 200) break;
    const payload = JSON.parse(res.text) as {
      components?: {
        snapshot?: string;
        effects?: { dispatches?: { name?: string; params?: { items?: AniZoneItem[]; nextCursor?: string; hasMore?: boolean } }[] };
      }[];
    };
    const comp = payload.components?.[0];
    const dispatch = comp?.effects?.dispatches?.find((d) => d.name === 'items-loaded')?.params;
    if (!comp?.snapshot || !Array.isArray(dispatch?.items)) break;
    items = [...items, ...dispatch.items];
    snapshot = comp.snapshot;
    cursor = dispatch.nextCursor ?? null;
    hasMore = Boolean(dispatch.hasMore);
    cookies = mergeCookies(cookies, res.setCookies);
    pages += 1;
  }

  const seen = new Set<number>();
  const out: { number: number; hasSub: boolean }[] = [];
  for (const item of items) {
    const number = parseEpisodeNumber(item);
    if (!number || seen.has(number)) continue;
    seen.add(number);
    out.push({ number, hasSub: Number(item.videos_count ?? 1) > 0 });
  }
  return out.sort((a, b) => a.number - b.number);
}

export const anizoneProvider: DirectProviderModule = {
  id: 'anizone',
  async watch(anilistId, audio, episode, ctx) {
    if (audio === 'dub') throw new Error('AniZone only provides subtitled streams');
    if (!ctx) throw new Error('AniZone requires anime context');

    const [series, offset] = await Promise.all([
      resolveSeries(anilistId, ctx),
      getPrequelOffset(anilistId).catch(() => 0),
    ]);
    const expected = expectedEpisodeCount(ctx.media, ctx.anizip);
    const episodes = await scrapeEpisodes(series.slug, expected ? expected + offset : null);

    let sourceNumber = episode;
    if (expected && offset) {
      const localHits = episodes.filter((e) => e.number >= 1 && e.number <= expected).length;
      const offsetHits = episodes.filter((e) => e.number > offset && e.number <= offset + expected).length;
      if (offsetHits > localHits) sourceNumber = episode + offset;
    }

    const found = episodes.find((e) => e.number === sourceNumber);
    if (!found || !found.hasSub) {
      throw new Error(`AniZone episode ${episode} not found`);
    }

    const html = await directFetchText(`${BASE}/anime/${series.slug}/${sourceNumber}`, {
      Referer: `${BASE}/anime/${series.slug}`,
    });
    const playerMatch = html.match(/vidstackPlayer\s*\(\s*JSON\.parse\('((?:[^'\\]|\\.)*)'\)\s*\)/is);
    const player = decodeJsonArg(playerMatch?.[1]) as {
      src?: string;
      subtitles?: { file?: string; title?: string; language?: string; format?: string; default?: boolean }[];
    } | null;

    if (!player?.src) {
      throw new Error(`AniZone player payload not found for episode ${episode}`);
    }

    const subtitles: DirectSubtitle[] = (player.subtitles ?? [])
      .filter((s) => Boolean(s.file))
      .map((s) => ({
        url: normalizeUrl(s.file),
        label: s.title || 'Subtitle',
        srclang: s.language || 'en',
        format: s.format || 'vtt',
        default: Boolean(s.default),
      }));

    const stream: DirectStream = {
      url: normalizeUrl(player.src),
      type: 'hls',
      server: 'AniZone',
      audio: 'sub',
      referer: `${BASE}/anime/${series.slug}/${sourceNumber}`,
      subtitles,
      priority: 1,
      isActive: true,
    };
    return [stream];
  },
};
