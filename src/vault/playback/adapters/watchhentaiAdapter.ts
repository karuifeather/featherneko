/**
 * Vault WatchHentai playback adapter: searches watchhentai.net series, matches by AniList titles
 * and year, scrapes the episode player page, and decodes direct MP4/HLS sources with required
 * Referer/Origin headers. Memory only (via vault memCache, cleared on lock/exit); never logs.
 */
import { base64ToBytes, bytesToUtf8 } from '@/utils/direct/crypto';
import { directFetchText } from '@/utils/direct/http';
import { buildSearchQueries, norm, titleScore } from '@/utils/direct/match';
import { invalidateVaultKey, vaultCached, vaultKey } from '@/vault/memCache';
import type { VaultAudio, VaultProvider, VaultResolveRequest, VaultSource, VaultStreamType } from '../types';

const BASE_URL = 'https://watchhentai.net';
const MEDIA_HEADERS: Record<string, string> = {
  Referer: `${BASE_URL}/`,
  Origin: BASE_URL,
};
const FETCH_TIMEOUT_MS = 15_000;
const MAX_TITLES = 3;
const MAX_QUERIES = 4;
const MAX_SERIES_TRIES = 2;
const MIN_SERIES_SCORE = 0.55;
const EARLY_MATCH_SCORE = 0.85;
const DEFAULT_XOR_KEY = 13;
const DEFAULT_XOR_MOD = 17;

export type WatchHentaiFetch = (url: string, referer?: string) => Promise<string>;

export interface WatchHentaiSearchItem {
  slug: string;
  title: string;
  url: string;
  year: number | null;
  uncensored: boolean;
}

export interface WatchHentaiEpisodeItem {
  number: number;
  title: string;
  url: string;
  isPreview: boolean;
  audio: VaultAudio;
}

interface ScoredSeries extends WatchHentaiSearchItem {
  score: number;
}

interface RawSourceEntry {
  file?: string;
  type?: string;
  label?: string;
}

function decodeHtml(str: string): string {
  return str
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&hellip;/gi, '...')
    .trim();
}

function resolveWatchHentaiUrl(raw: string): string | null {
  const clean = decodeHtml(raw).trim();
  if (!clean || /^(?:about|data|javascript):/i.test(clean)) return null;
  if (/^https?:\/\//i.test(clean)) return clean;
  if (clean.startsWith('//')) return `https:${clean}`;
  if (clean.startsWith('/')) return `${BASE_URL}${clean}`;
  return null;
}

/** Decode the current watchhentai.net player obfuscation: base64url -> XOR -> reverse -> base64. */
export function decodeWhMediaUrl(
  encoded: string,
  xorKey = DEFAULT_XOR_KEY,
  xorMod = DEFAULT_XOR_MOD
): string | null {
  const trimmed = encoded.replace(/\\\//g, '/').trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return decodeHtml(trimmed);
  if (xorMod <= 0) return null;
  try {
    const x = base64ToBytes(trimmed);
    if (!x.length) return null;
    let rev = '';
    for (let i = 0; i < x.length; i++) {
      rev += String.fromCharCode(x[i] ^ ((xorKey + (i % xorMod)) & 255));
    }
    const unreversed = rev.split('').reverse().join('');
    const url = decodeHtml(bytesToUtf8(base64ToBytes(unreversed))).trim();
    return /^https?:\/\/\S+$/i.test(url) ? url : null;
  } catch {
    return null;
  }
}

export function parseWatchHentaiSearch(html: string): WatchHentaiSearchItem[] {
  const scoped =
    html.match(/<div\s+id=["']archive-content["'][^>]*>([\s\S]*?)(?=<div\s+class=["'](?:pagination|sidebar))/i)?.[1] ??
    html.match(/<div\s+class=["']search-page["'][^>]*>([\s\S]*?)(?=<div\s+class=["']sidebar)/i)?.[1] ??
    html;

  // Skip the user-uploads "items-porn" tab if somehow returned.
  if (/\bitems-porn\b/i.test(html.match(/<div\s+id=["']archive-content["'][^>]*class=["']([^"']+)["']/i)?.[1] ?? '')) {
    return [];
  }

  const out: WatchHentaiSearchItem[] = [];
  const seen = new Set<string>();
  const articleRe = /<article\b[^>]*>([\s\S]*?)<\/article>/gi;
  let m: RegExpExecArray | null;
  while ((m = articleRe.exec(scoped)) !== null) {
    const art = m[1];
    const urlM = art.match(/href=["'](https?:\/\/watchhentai\.net\/series\/([^"'/?#]+)\/?|\/series\/([^"'/?#]+)\/?)["']/i);
    if (!urlM) continue;
    const slug = (urlM[2] || urlM[3] || '').trim();
    const url = resolveWatchHentaiUrl(urlM[1]);
    if (!slug || !url || seen.has(slug)) continue;

    const titleM =
      art.match(/<h3[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>\s*<\/h3>/i) ??
      art.match(/<div\s+class=["']title["'][^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>/i);
    const rawTitle =
      titleM?.[1]?.replace(/<[^>]+>/g, '') ??
      art.match(/\balt=["']([^"']+)["']/i)?.[1] ??
      art.match(/\btitle=["']([^"']+)["']/i)?.[1] ??
      slug.replace(/-/g, ' ');
    const title = decodeHtml(rawTitle.replace(/\s+/g, ' '));
    if (!title) continue;

    const yearM = art.match(/buttonyear[^>]*>[\s\S]*?(\d{4})/i) ?? art.match(/class=["']year["'][^>]*>(\d{4})/i);
    const year = yearM ? Number(yearM[1]) : null;
    const uncensored = /\bbuttonuncensured\b/i.test(art);

    seen.add(slug);
    out.push({ slug, title, url, year, uncensored });
  }
  return out;
}

export function parseWatchHentaiEpisodes(html: string): WatchHentaiEpisodeItem[] {
  const ul = html.match(/<ul[^>]*class=["']episodios["'][^>]*>([\s\S]*?)<\/ul>/i)?.[1] ?? '';
  if (!ul) return [];

  const episodes: WatchHentaiEpisodeItem[] = [];
  const liRe = /<li[^>]*class=["'][^"']*\bmark-(\d+)\b[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
  let m: RegExpExecArray | null;
  while ((m = liRe.exec(ul)) !== null) {
    const number = parseInt(m[1], 10);
    if (!Number.isFinite(number) || number <= 0) continue;
    const li = m[2];
    const hrefM = li.match(/href=["'](https?:\/\/watchhentai\.net\/videos\/[^"'#]+|\/videos\/[^"'#]+)["']/i);
    const url = hrefM ? resolveWatchHentaiUrl(hrefM[1]) : null;
    if (!url) continue;

    const titleRaw =
      li.match(/<span[^>]*class=["']eptitle["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] ??
      li.match(/\btitle=["']([^"']+)["']/i)?.[1] ??
      li.match(/<a[^>]*>([\s\S]*?)<\/a>/i)?.[1] ??
      `Episode ${number}`;
    const title = decodeHtml(titleRaw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));
    const isPreview = /\bpreview\b/i.test(title);
    const audio: VaultAudio = /\bdub\b/i.test(title) ? 'dub' : 'sub';
    episodes.push({ number, title, url, isPreview, audio });
  }
  episodes.sort((a, b) => a.number - b.number);
  return episodes;
}

export function extractWatchHentaiPlayerUrl(html: string): string | null {
  const patterns = [
    /\bdata-primary-player-url=["']([^"']+)["']/i,
    /\bitemprop=["']contentUrl["'][^>]*\bcontent=["']([^"']+)["']/i,
    /\bcontent=["']([^"']+)["'][^>]*\bitemprop=["']contentUrl["']/i,
    /<iframe[^>]*\bid=["']search_iframe["'][^>]*\bdata-litespeed-src=["']([^"']+)["']/i,
    /<iframe[^>]*\bid=["']search_iframe["'][^>]*\bsrc=["']([^"']+)["']/i,
    /<iframe[^>]*\bclass=["'][^"']*metaframe[^"']*["'][^>]*\b(?:data-litespeed-src|src)=["']([^"']+)["']/i,
    /\bdata-alternate-player-url=["']([^"']+)["']/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (!m?.[1]) continue;
    const url = resolveWatchHentaiUrl(m[1]);
    if (url && !/\/nullblank\b/i.test(url)) return url;
  }
  return null;
}

function detectStreamType(url: string, mime?: string): VaultStreamType {
  if (/\.m3u8(\?|$)/i.test(url) || /mpegurl/i.test(mime ?? '')) return 'hls';
  if (/\.mpd(\?|$)/i.test(url) || /\bdash\b/i.test(mime ?? '')) return 'dash';
  return 'mp4';
}

function extractQuality(label: string | undefined, url: string): string | null {
  const cleanLabel = (label ?? '').trim();
  if (cleanLabel && cleanLabel.toLowerCase() !== 'default') return cleanLabel;
  return url.match(/_(\d{3,4}p)\./i)?.[1] ?? null;
}

function buildSource(url: string, audio: VaultAudio, label?: string, mime?: string): VaultSource {
  const quality = extractQuality(label, url);
  return {
    url,
    type: detectStreamType(url, mime),
    label: quality ? `WatchHentai · ${quality}` : 'WatchHentai',
    audio,
    headers: { ...MEDIA_HEADERS },
  };
}

function extractDecoderParams(html: string): { key: number; mod: number } {
  const fnM = html.match(/function\s+whDecodeMediaUrl\s*\([^)]*\)\s*\{([\s\S]{0,400}?)return\s+atob/);
  const body = fnM?.[1] ?? '';
  const kM = body.match(/\bk\s*=\s*(\d+)/);
  const modM = body.match(/\+\s*[a-zA-Z_$][\w$]*\s*%\s*(\d+)/) ?? body.match(/\bi\s*%\s*(\d+)/);
  const key = kM ? Number(kM[1]) : DEFAULT_XOR_KEY;
  const mod = modM ? Number(modM[1]) : DEFAULT_XOR_MOD;
  return {
    key: Number.isFinite(key) ? key : DEFAULT_XOR_KEY,
    mod: Number.isFinite(mod) && mod > 0 ? mod : DEFAULT_XOR_MOD,
  };
}

export function parseWatchHentaiPlayerPage(
  html: string,
  playerUrl: string,
  audio: VaultAudio = 'sub'
): VaultSource[] {
  const { key, mod } = extractDecoderParams(html);
  const seen = new Set<string>();
  const out: VaultSource[] = [];

  const pushEntry = (entry: RawSourceEntry) => {
    if (!entry.file) return;
    const decoded = decodeWhMediaUrl(entry.file, key, mod);
    if (!decoded || seen.has(decoded)) return;
    seen.add(decoded);
    out.push(buildSource(decoded, audio, entry.label, entry.type));
  };

  // 1. Current primary player: `var whJwSources = [...]` with XOR/base64url-encoded `file`.
  const whMatch = html.match(/\bvar\s+whJwSources\s*=\s*(\[[\s\S]*?\])\s*;/);
  if (whMatch?.[1]) {
    try {
      const parsed = JSON.parse(whMatch[1]) as RawSourceEntry[];
      if (Array.isArray(parsed)) {
        for (const item of parsed) pushEntry(item);
      }
    } catch {
      // Fall through to legacy extractors.
    }
  }

  // 2. Plaintext `sources: [{ file, type, label }]`.
  if (!out.length) {
    const srcBlock = html.match(/\bsources\s*:\s*\[([\s\S]*?)\]/);
    if (srcBlock?.[1]) {
      const objRe = /\{([\s\S]*?)\}/g;
      let em: RegExpExecArray | null;
      while ((em = objRe.exec(srcBlock[1])) !== null) {
        const entry = em[1];
        const file = entry.match(/["']?file["']?\s*:\s*["']([^"']+)["']/)?.[1];
        const type = entry.match(/["']?type["']?\s*:\s*["']([^"']+)["']/)?.[1];
        const label = entry.match(/["']?label["']?\s*:\s*["']([^"']+)["']/)?.[1];
        if (file) pushEntry({ file, type, label });
      }
    }
  }

  // 3. `var jw = { "file": ... }`.
  if (!out.length) {
    const jwM = html.match(/\bvar\s+jw\s*=\s*(\{[\s\S]*?\})\s*(?:;|<\/script>)/);
    const file = jwM?.[1]?.match(/"file"\s*:\s*"([^"]+)"/)?.[1];
    if (file) pushEntry({ file });
  }

  // 4. Legacy `?source=` query parameter on `/jwplayer/?source=...`.
  if (!out.length) {
    try {
      const directParam = new URL(playerUrl).searchParams.get('source');
      if (directParam && /^https?:\/\//i.test(directParam)) {
        pushEntry({ file: directParam });
      }
    } catch {
      // Ignore invalid playerUrl.
    }
  }

  // 5. Last-resort fallback: JSON-LD contentUrl (some episodes return 404 without quality suffix).
  if (!out.length) {
    const ldM = html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i);
    if (ldM?.[1]) {
      try {
        const ld = JSON.parse(ldM[1].trim()) as { contentUrl?: string };
        if (ld.contentUrl) pushEntry({ file: ld.contentUrl });
      } catch {
        const cu = ldM[1].match(/"contentUrl"\s*:\s*"([^"]+)"/)?.[1];
        if (cu) pushEntry({ file: cu });
      }
    }
  }

  return out;
}

function buildQueries(titles: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const latin = titles.filter((t) => norm(t).length >= 2).slice(0, MAX_TITLES);
  for (const t of latin) {
    for (const q of buildSearchQueries(t)) {
      const k = norm(q);
      if (k.length < 2 || seen.has(k)) continue;
      seen.add(k);
      out.push(q);
      if (out.length >= MAX_QUERIES) return out;
    }
  }
  return out;
}

function scoreCandidates(
  candidates: WatchHentaiSearchItem[],
  latinTitles: string[],
  seasonYear?: number | null
): ScoredSeries[] {
  const scored: ScoredSeries[] = [];
  for (const cand of candidates) {
    let best = 0;
    for (const t of latinTitles) {
      best = Math.max(best, titleScore(t, cand.title, cand.slug));
    }
    if (seasonYear && cand.year === seasonYear) best += 0.05;
    if (cand.uncensored) best += 0.01;
    if (best >= MIN_SERIES_SCORE) scored.push({ ...cand, score: best });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored;
}

function pickEpisode(
  episodes: WatchHentaiEpisodeItem[],
  episodeNumber: number,
  audio: VaultAudio = 'sub'
): WatchHentaiEpisodeItem | null {
  const matches = episodes.filter((e) => e.number === episodeNumber && !e.isPreview);
  if (!matches.length) return null;
  return matches.find((e) => e.audio === audio) ?? matches[0];
}

export interface WatchHentaiDeps {
  fetchText: WatchHentaiFetch;
}

export function createWatchHentaiProvider(deps: WatchHentaiDeps): VaultProvider {
  return {
    id: 'watchhentai',
    name: 'WatchHentai',
    titleMode: 'all',
    async resolve(req: VaultResolveRequest, { signal }) {
      const latinTitles = req.titles.filter((t) => norm(t).length >= 2);
      const queries = buildQueries(req.titles);
      if (!queries.length) return { status: 'empty' };

      const cacheKey = vaultKey('wh-series', req.anilistId);
      const resolveSeriesEpisodes = async (): Promise<{ url: string; episodes: WatchHentaiEpisodeItem[] }[]> => {
        const bySlug = new Map<string, WatchHentaiSearchItem>();
        let failures = 0;
        let lastErr: unknown;

        for (const q of queries) {
          if (signal?.aborted) throw new Error('aborted');
          try {
            const html = await deps.fetchText(`${BASE_URL}/?s=${encodeURIComponent(q)}`, `${BASE_URL}/`);
            for (const item of parseWatchHentaiSearch(html)) {
              if (!bySlug.has(item.slug)) bySlug.set(item.slug, item);
            }
          } catch (e) {
            failures += 1;
            lastErr = e;
            continue;
          }
          const top = scoreCandidates([...bySlug.values()], latinTitles, req.seasonYear)[0];
          if (top && top.score >= EARLY_MATCH_SCORE) break;
        }

        if (!bySlug.size && failures && failures === queries.length) {
          throw lastErr instanceof Error ? lastErr : new Error('search failed');
        }

        const ranked = scoreCandidates([...bySlug.values()], latinTitles, req.seasonYear).slice(0, MAX_SERIES_TRIES);
        const out: { url: string; episodes: WatchHentaiEpisodeItem[] }[] = [];
        let seriesErr: unknown;
        let seriesFails = 0;
        for (const cand of ranked) {
          try {
            const seriesHtml = await deps.fetchText(cand.url, `${BASE_URL}/`);
            const episodes = parseWatchHentaiEpisodes(seriesHtml);
            if (episodes.length) out.push({ url: cand.url, episodes });
          } catch (e) {
            seriesFails += 1;
            seriesErr = e;
          }
        }
        if (!out.length && seriesFails && seriesFails === ranked.length) {
          throw seriesErr instanceof Error ? seriesErr : new Error('series fetch failed');
        }
        return out;
      };

      const matched = await vaultCached(cacheKey, resolveSeriesEpisodes);
      if (signal?.aborted) throw new Error('aborted');
      if (!matched.length) {
        invalidateVaultKey(cacheKey);
        return { status: 'empty' };
      }

      let lastErr: unknown;
      let tried = 0;
      let failed = 0;
      for (const series of matched) {
        const ep = pickEpisode(series.episodes, req.episode, req.audio ?? 'sub');
        if (!ep) continue;
        tried += 1;
        if (signal?.aborted) throw new Error('aborted');
        try {
          const watchHtml = await deps.fetchText(ep.url, series.url);
          const playerUrl = extractWatchHentaiPlayerUrl(watchHtml);
          if (!playerUrl) continue;
          if (signal?.aborted) throw new Error('aborted');
          const playerHtml = await deps.fetchText(playerUrl, ep.url);
          const sources = parseWatchHentaiPlayerPage(playerHtml, playerUrl, ep.audio);
          if (sources.length) return { status: 'ok', sources };
        } catch (e) {
          failed += 1;
          lastErr = e;
        }
      }

      if (tried && failed === tried) {
        throw lastErr instanceof Error ? lastErr : new Error('watch fetch failed');
      }
      return { status: 'empty' };
    },
  };
}

/** Production instance: uses shared directFetchText (native desktop UA or web/LocalServer proxy). */
export const vaultWatchHentaiProvider: VaultProvider = createWatchHentaiProvider({
  fetchText: (url, referer) =>
    directFetchText(url, referer ? { Referer: referer } : undefined, FETCH_TIMEOUT_MS),
});
