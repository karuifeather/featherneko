/**
 * Vault HStream playback adapter: searches hstream.moe, matches AniList title + episode, reads the
 * watch page's episode_id + CSRF/session cookies, and calls POST /player/api for multi-CDN MP4/DASH
 * streams and soft English VTT subtitles. Memory only (vault memCache); never logs.
 */
import { Platform } from 'react-native';
import { directRequestFull, type DirectHttpResponse } from '@/utils/direct/http';
import { buildSearchQueries, norm, titleScore } from '@/utils/direct/match';
import { invalidateVaultKey, vaultCached, vaultKey } from '@/vault/memCache';
import type { VaultProvider, VaultResolveRequest, VaultSource, VaultSubtitle } from '../types';

const BASE_URL = 'https://hstream.moe';
const FETCH_TIMEOUT_MS = 15_000;
const MAX_TITLES = 3;
const MAX_QUERIES = 4;
const MAX_DOMAINS = 2;
const MIN_SERIES_SCORE = 0.55;
const EARLY_MATCH_SCORE = 0.85;

export interface HStreamRequestOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  jsonBody?: unknown;
}

export type HStreamRequest = (url: string, opts?: HStreamRequestOptions) => Promise<DirectHttpResponse>;

export interface HStreamCard {
  slug: string;
  baseSlug: string;
  seriesTitle: string;
  episode: number;
  url: string;
}

export interface HStreamApiResponse {
  stream_url?: string;
  stream_domains?: string[];
  asia_stream_domains?: string[];
  interpolated_uhd?: number | boolean;
  extra_subtitles?: (string | { url?: string; label?: string; lang?: string; srclang?: string })[];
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
    .trim();
}

function stripTrailingEpisode(title: string): string {
  return title.replace(/\s*[-–—]\s*(?:ep(?:isode)?\.?\s*)?\d+\s*$/i, '').trim();
}

export function parseHStreamSearch(html: string): HStreamCard[] {
  const out: HStreamCard[] = [];
  const seen = new Set<string>();
  const cardRe = /<div\s+wire:key=["']episode-\d+["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = cardRe.exec(html)) !== null) {
    const block = m[1];
    const hrefM = block.match(/href=["'](https?:\/\/hstream\.moe\/hentai\/([^"'/?#]+)\/?|\/hentai\/([^"'/?#]+)\/?)["']/i);
    if (!hrefM) continue;
    const slug = (hrefM[2] || hrefM[3] || '').trim();
    if (!slug || seen.has(slug)) continue;
    const url = hrefM[1].startsWith('http') ? hrefM[1] : `${BASE_URL}${hrefM[1]}`;

    const epM = slug.match(/-(\d+)$/);
    const episode = epM ? parseInt(epM[1], 10) : 1;
    const baseSlug = epM ? slug.slice(0, -epM[0].length) : slug;

    const rawTitle =
      block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)?.[1]?.replace(/<[^>]+>/g, ' ') ??
      block.match(/<img[^>]+alt=["']([^"']+)["']/i)?.[1] ??
      slug.replace(/-/g, ' ');
    const fullTitle = decodeHtml(rawTitle.replace(/\s+/g, ' '));
    const seriesTitle = stripTrailingEpisode(fullTitle) || baseSlug.replace(/-/g, ' ');
    if (!seriesTitle) continue;

    seen.add(slug);
    out.push({ slug, baseSlug, seriesTitle, episode, url });
  }
  return out;
}

export function parseHStreamWatchPage(
  html: string,
  setCookies: string[]
): { episodeId: string; csrfToken: string | null; cookieHeader: string } | null {
  const idM =
    html.match(/\bid=["']e_id["'][^>]*\bvalue=["'](\d+)["']/i) ??
    html.match(/\bname=["']e_id["'][^>]*\bvalue=["'](\d+)["']/i) ??
    html.match(/\be_id["']?\s*[:=]\s*["']?(\d+)/i);
  if (!idM?.[1]) return null;

  const csrfToken =
    html.match(/<meta[^>]+name=["']csrf-token["'][^>]+content=["']([^"']+)["']/i)?.[1] ??
    html.match(/\bname=["']_token["'][^>]+value=["']([^"']+)["']/i)?.[1] ??
    html.match(/\bdata-csrf=["']([^"']+)["']/i)?.[1] ??
    html.match(/"csrf"\s*:\s*"([^"]+)"/i)?.[1] ??
    null;

  const pairs: string[] = [];
  for (const raw of setCookies) {
    const pair = raw.split(';')[0]?.trim();
    if (pair && pair.includes('=')) pairs.push(pair);
  }

  return { episodeId: idM[1], csrfToken, cookieHeader: pairs.join('; ') };
}

export function buildHStreamMedia(
  api: HStreamApiResponse,
  options: { supportsDash?: boolean } = {}
): { sources: VaultSource[]; subtitles: VaultSubtitle[] } {
  const streamPath = String(api.stream_url ?? '').replace(/^\/+|\/+$/g, '');
  if (!streamPath) return { sources: [], subtitles: [] };

  const domains: string[] = [];
  const seenDom = new Set<string>();
  for (const d of [...(api.stream_domains ?? []), ...(api.asia_stream_domains ?? [])]) {
    const clean = String(d ?? '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(clean) || seenDom.has(clean)) continue;
    seenDom.add(clean);
    domains.push(clean);
    if (domains.length >= MAX_DOMAINS) break;
  }
  if (!domains.length) return { sources: [], subtitles: [] };

  const sources: VaultSource[] = [];
  domains.forEach((dom, idx) => {
    const base = `${dom}/${streamPath}`;
    const mirror = idx > 0 ? ' (Mirror)' : '';
    sources.push({
      url: `${base}/x264.720p.mp4`,
      type: 'mp4',
      label: `HStream · 720p${mirror}`,
      audio: 'sub',
    });
    if (options.supportsDash && idx === 0) {
      sources.push({
        url: `${base}/1080/manifest.mpd`,
        type: 'dash',
        label: 'HStream · 1080p',
        audio: 'sub',
      });
      if (api.interpolated_uhd) {
        sources.push({
          url: `${base}/2160/manifest.mpd`,
          type: 'dash',
          label: 'HStream · 2160p',
          audio: 'sub',
        });
      }
      sources.push({
        url: `${base}/720/manifest.mpd`,
        type: 'dash',
        label: 'HStream · 720p DASH',
        audio: 'sub',
      });
    }
  });

  const primaryBase = `${domains[0]}/${streamPath}`;
  const subtitles: VaultSubtitle[] = [
    { url: `${primaryBase}/eng.vtt`, label: 'English', srclang: 'en', format: 'vtt', default: true },
  ];
  for (const extra of api.extra_subtitles ?? []) {
    if (typeof extra === 'string' && /^https?:\/\//i.test(extra)) {
      subtitles.push({ url: extra, label: 'Subtitle', srclang: 'und', format: 'vtt' });
    } else if (extra && typeof extra === 'object' && extra.url && /^https?:\/\//i.test(extra.url)) {
      subtitles.push({
        url: extra.url,
        label: extra.label || 'Subtitle',
        srclang: extra.srclang || extra.lang || 'und',
        format: extra.url.endsWith('.ass') ? 'ass' : 'vtt',
      });
    }
  }

  return { sources, subtitles };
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

function scoreCards(cards: HStreamCard[], latinTitles: string[]): (HStreamCard & { score: number })[] {
  const out: (HStreamCard & { score: number })[] = [];
  for (const card of cards) {
    let best = 0;
    for (const t of latinTitles) {
      best = Math.max(best, titleScore(t, card.seriesTitle, card.baseSlug));
    }
    if (best >= MIN_SERIES_SCORE) out.push({ ...card, score: best });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

export interface HStreamDeps {
  request: HStreamRequest;
  supportsDash?: boolean;
}

export function createHStreamProvider(deps: HStreamDeps): VaultProvider {
  return {
    id: 'hstream',
    name: 'HStream',
    titleMode: 'all',
    async resolve(req: VaultResolveRequest, { signal }) {
      const latinTitles = req.titles.filter((t) => norm(t).length >= 2);
      const queries = buildQueries(req.titles);
      if (!queries.length) return { status: 'empty' };

      const cacheKey = vaultKey('hstream-cards', req.anilistId);
      const loadCards = async (): Promise<(HStreamCard & { score: number })[]> => {
        const bySlug = new Map<string, HStreamCard>();
        let failures = 0;
        let lastErr: unknown;

        for (const q of queries) {
          try {
            const res = await deps.request(`${BASE_URL}/search?search=${encodeURIComponent(q)}`, {
              headers: { Referer: `${BASE_URL}/` },
            });
            if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
            for (const c of parseHStreamSearch(res.text)) {
              if (!bySlug.has(c.slug)) bySlug.set(c.slug, c);
            }
          } catch (e) {
            failures += 1;
            lastErr = e;
            continue;
          }
          const top = scoreCards([...bySlug.values()], latinTitles)[0];
          if (top && top.score >= EARLY_MATCH_SCORE) break;
        }

        if (!bySlug.size && failures && failures === queries.length) {
          throw lastErr instanceof Error ? lastErr : new Error('search failed');
        }
        return scoreCards([...bySlug.values()], latinTitles);
      };

      const matched = await vaultCached(cacheKey, loadCards);
      if (signal?.aborted) throw new Error('aborted');
      if (!matched.length) {
        invalidateVaultKey(cacheKey);
        return { status: 'empty' };
      }

      const candidates: string[] = [];
      const exact = matched.filter((c) => c.episode === req.episode);
      for (const c of exact) candidates.push(c.url);
      // If search only returned other episodes of the top series, try its canonical `-<ep>` slug too.
      if (!candidates.length && matched[0].baseSlug) {
        candidates.push(`${BASE_URL}/hentai/${matched[0].baseSlug}-${req.episode}`);
      }

      let lastErr: unknown;
      let failures = 0;
      for (const epUrl of candidates.slice(0, 2)) {
        if (signal?.aborted) throw new Error('aborted');
        try {
          const watchRes = await deps.request(epUrl, { headers: { Referer: `${BASE_URL}/` } });
          if (watchRes.status !== 200) {
            if (watchRes.status === 404) continue;
            throw new Error(`HTTP ${watchRes.status}`);
          }
          const watch = parseHStreamWatchPage(watchRes.text, watchRes.setCookies);
          if (!watch) continue;

          if (signal?.aborted) throw new Error('aborted');
          const apiHeaders: Record<string, string> = {
            Accept: 'application/json',
            Referer: epUrl,
            Origin: BASE_URL,
          };
          if (watch.cookieHeader) apiHeaders.Cookie = watch.cookieHeader;
          // X-CSRF-TOKEN (plus `_token` in body) works on both web stream-proxy and existing Android LocalHttpServer.
          if (watch.csrfToken) apiHeaders['X-CSRF-TOKEN'] = watch.csrfToken;

          const apiRes = await deps.request(`${BASE_URL}/player/api`, {
            method: 'POST',
            headers: apiHeaders,
            jsonBody: {
              episode_id: watch.episodeId,
              ...(watch.csrfToken ? { _token: watch.csrfToken } : {}),
            },
          });
          if (apiRes.status !== 200) throw new Error(`HTTP ${apiRes.status}`);
          const data = JSON.parse(apiRes.text) as HStreamApiResponse;
          const { sources, subtitles } = buildHStreamMedia(data, { supportsDash: deps.supportsDash });
          if (sources.length) return { status: 'ok', sources, subtitles };
        } catch (e) {
          failures += 1;
          lastErr = e;
        }
      }

      if (failures && failures === candidates.slice(0, 2).length) {
        throw lastErr instanceof Error ? lastErr : new Error('hstream resolve failed');
      }
      return { status: 'empty' };
    },
  };
}

/** Production instance: routes via shared directRequestFull (native desktop UA or LocalServer/web proxy). */
export const vaultHStreamProvider: VaultProvider = createHStreamProvider({
  supportsDash: Platform.OS === 'android',
  request: (url, opts) =>
    directRequestFull(url, {
      method: opts?.method ?? 'GET',
      headers: opts?.headers,
      jsonBody: opts?.jsonBody,
      timeoutMs: FETCH_TIMEOUT_MS,
    }),
});
