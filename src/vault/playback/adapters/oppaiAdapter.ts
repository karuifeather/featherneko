/**
 * Vault OppaiStream playback adapter: searches oppai.stream via POST /api/search.php, matches AniList
 * title + episode, reads the watch page's inline media config, and returns direct HLS/DASH (layout 2)
 * or MP4/WebM (layout 1) streams plus any VTT subtitles. Memory only (vault memCache); never logs.
 */
import { Platform } from 'react-native';
import { directRequestFull, type DirectHttpResponse } from '@/utils/direct/http';
import { buildSearchQueries, norm, titleScore } from '@/utils/direct/match';
import { invalidateVaultKey, vaultCached, vaultKey } from '@/vault/memCache';
import type { VaultProvider, VaultResolveRequest, VaultSource, VaultSubtitle } from '../types';

const BASE_URL = 'https://oppai.stream';
const FETCH_TIMEOUT_MS = 15_000;
const MAX_TITLES = 3;
const MAX_QUERIES = 4;
const MIN_SERIES_SCORE = 0.55;
const EARLY_MATCH_SCORE = 0.85;

export interface OppaiRequestOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
}

export type OppaiRequest = (url: string, opts?: OppaiRequestOptions) => Promise<DirectHttpResponse>;

export interface OppaiSearchCard {
  url: string;
  title: string;
  slug: string;
  episode: number;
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

function stripFromSuffix(url: string): string {
  return url.replace(/\/from\/[^/?#]+.*$/i, '');
}

export function parseOppaiSearch(html: string): OppaiSearchCard[] {
  const out: OppaiSearchCard[] = [];
  const seen = new Set<string>();
  const cardRe = /<a\b([^>]*\bhref=["'](https?:\/\/oppai\.stream\/watch\/[^"']+|\/watch\/[^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = cardRe.exec(html)) !== null) {
    const attrs = m[1];
    const rawHref = decodeHtml(m[2]);
    const inner = m[3];
    const fullUrl = rawHref.startsWith('http') ? rawHref : `${BASE_URL}${rawHref}`;
    const cleanUrl = stripFromSuffix(fullUrl);
    if (seen.has(cleanUrl)) continue;

    const pathPart = cleanUrl.split('/watch/')[1] ?? '';
    let decodedSlug = pathPart;
    try {
      decodedSlug = decodeURIComponent(pathPart);
    } catch {
      // Keep raw path segment.
    }
    const epFromAttr = attrs.match(/\bepid=["']?(\d+)["']?/i)?.[1];
    const epFromSlug = decodedSlug.match(/-(\d+)$/)?.[1];
    const episode = parseInt(epFromAttr || epFromSlug || '1', 10) || 1;
    const slug = decodedSlug.replace(/-\d+$/, '').trim();

    const titleRaw =
      inner.match(/class=["'][^"']*\bepisode-title\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|span|p|h[1-6])>/i)?.[1] ??
      inner.match(/<img[^>]+class=["'][^"']*\bcover\b[^"']*["'][^>]*\balt=["']([^"']+)["']/i)?.[1] ??
      inner.match(/\balt=["']([^"']+)["']/i)?.[1] ??
      slug;
    const title = decodeHtml(titleRaw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));
    if (!title) continue;

    seen.add(cleanUrl);
    out.push({ url: cleanUrl, title, slug, episode });
  }
  return out;
}

export function parseOppaiWatchPage(
  html: string,
  options: { supportsDash?: boolean } = {}
): { sources: VaultSource[]; subtitles: VaultSubtitle[] } {
  const storageBase = (html.match(/\bvar\s+storageBase\s*=\s*"([^"]+)"/)?.[1] ?? '')
    .replace(/\\\//g, '/')
    .replace(/\/+$/, '');
  const folder = (html.match(/\bvar\s+folder\s*=\s*"([^"]+)"/)?.[1] ?? '').replace(/\\\//g, '/').replace(/^\/+|\/+$/g, '');
  if (!/^https?:\/\//i.test(storageBase) || !folder) return { sources: [], subtitles: [] };

  const layout = Number(html.match(/\bvar\s+layout\s*=\s*(\d+)/)?.[1] ?? 1);
  const ep = Number(html.match(/\bvar\s+ep\s*=\s*["']?(\d+)/)?.[1] ?? 1);
  const epPad = String(Number.isFinite(ep) && ep > 0 ? ep : 1).padStart(2, '0');
  const resStr = html.match(/\bvar\s+res\s*=\s*"([^"]*)"/)?.[1] ?? '';
  const lockedRes = (html.match(/\bvar\s+lockedRes\s*=\s*"([^"]*)"/)?.[1] ?? '').toLowerCase();

  let resList: string[] = [];
  const resListRaw = html.match(/\bvar\s+resList\s*=\s*(\[[^\]]*\])/);
  if (resListRaw?.[1]) {
    try {
      const parsed = JSON.parse(resListRaw[1]);
      if (Array.isArray(parsed)) resList = parsed.map((r) => String(r).toLowerCase());
    } catch {
      resList = [];
    }
  }
  if (!resList.length) resList = ['1080', '720'];

  const encodedFolder = folder
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const base = `${storageBase}/${encodedFolder}`;

  const sources: VaultSource[] = [];
  if (layout === 2) {
    const order = ['1080', '720', '4k'];
    const available = order.filter((r) => resList.includes(r) && r !== lockedRes);
    const picked = available.length ? available : ['1080', '720'];
    for (const r of picked) {
      const folderName = r === '4k' ? '4K' : `${r}p`;
      const labelRes = r === '4k' ? '2160p' : `${r}p`;
      if (r !== '4k') {
        sources.push({
          url: `${base}/${folderName}/dash${epPad}/master.m3u8`,
          type: 'hls',
          label: `OppaiStream · ${labelRes}`,
          audio: 'sub',
        });
      }
      if (options.supportsDash) {
        sources.push({
          url: `${base}/${folderName}/dash${epPad}/manifest.mpd`,
          type: 'dash',
          label: `OppaiStream · ${labelRes} DASH`,
          audio: 'sub',
        });
      }
    }
  } else {
    // Legacy layout 1: `res` like "4k-1" (mp4) or "4k-2" (webm).
    const isWebm = /-2(?:\b|,)/.test(resStr) && !/-1(?:\b|,)/.test(resStr);
    sources.push({
      url: `${base}/ep.${isWebm ? 'webm' : 'mp4'}`,
      type: 'mp4',
      label: isWebm ? 'OppaiStream · WebM' : 'OppaiStream · MP4',
      audio: 'sub',
    });
  }

  const subtitles: VaultSubtitle[] = [];
  const seenSub = new Set<string>();
  const subRe = /https?:(?:\\\/|\/){2}(?:\\\/|[^"'\s<>\\])+\.vtt(?:\?(?:\\\/|[^"'\s<>\\])*)?/gi;
  let sm: RegExpExecArray | null;
  while ((sm = subRe.exec(html)) !== null) {
    const subUrl = sm[0].replace(/\\\//g, '/');
    if (seenSub.has(subUrl)) continue;
    seenSub.add(subUrl);
    subtitles.push({
      url: subUrl,
      label: /_en\b|eng/i.test(subUrl) ? 'English' : 'Subtitle',
      srclang: /_en\b|eng/i.test(subUrl) ? 'en' : 'und',
      format: 'vtt',
      default: subtitles.length === 0,
    });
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

function scoreCards(cards: OppaiSearchCard[], latinTitles: string[]): (OppaiSearchCard & { score: number })[] {
  const out: (OppaiSearchCard & { score: number })[] = [];
  for (const c of cards) {
    let best = 0;
    for (const t of latinTitles) {
      best = Math.max(best, titleScore(t, c.title, c.slug));
    }
    if (best >= MIN_SERIES_SCORE) out.push({ ...c, score: best });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

export interface OppaiDeps {
  request: OppaiRequest;
  supportsDash?: boolean;
}

export function createOppaiProvider(deps: OppaiDeps): VaultProvider {
  return {
    id: 'oppaistream',
    name: 'OppaiStream',
    titleMode: 'all',
    async resolve(req: VaultResolveRequest, { signal }) {
      const latinTitles = req.titles.filter((t) => norm(t).length >= 2);
      const queries = buildQueries(req.titles);
      if (!queries.length) return { status: 'empty' };

      const cacheKey = vaultKey('oppai-cards', req.anilistId);
      const loadCards = async (): Promise<(OppaiSearchCard & { score: number })[]> => {
        const byUrl = new Map<string, OppaiSearchCard>();
        let failures = 0;
        let lastErr: unknown;

        for (const q of queries) {
          try {
            const body = new URLSearchParams({
              text: q,
              order: 'views',
              limit: '30',
              page: '1',
            }).toString();
            const res = await deps.request(`${BASE_URL}/api/search.php`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                Referer: `${BASE_URL}/search`,
                Origin: BASE_URL,
              },
              body,
            });
            if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
            for (const c of parseOppaiSearch(res.text)) {
              if (!byUrl.has(c.url)) byUrl.set(c.url, c);
            }
          } catch (e) {
            failures += 1;
            lastErr = e;
            continue;
          }
          const top = scoreCards([...byUrl.values()], latinTitles)[0];
          if (top && top.score >= EARLY_MATCH_SCORE) break;
        }

        if (!byUrl.size && failures && failures === queries.length) {
          throw lastErr instanceof Error ? lastErr : new Error('search failed');
        }
        return scoreCards([...byUrl.values()], latinTitles);
      };

      const matched = await vaultCached(cacheKey, loadCards);
      if (signal?.aborted) throw new Error('aborted');
      if (!matched.length) {
        invalidateVaultKey(cacheKey);
        return { status: 'empty' };
      }

      const exact = matched.filter((c) => c.episode === req.episode);
      if (!exact.length) return { status: 'empty' };

      let lastErr: unknown;
      let failures = 0;
      for (const card of exact.slice(0, 2)) {
        if (signal?.aborted) throw new Error('aborted');
        try {
          const watchRes = await deps.request(card.url, { headers: { Referer: `${BASE_URL}/` } });
          if (watchRes.status !== 200) {
            if (watchRes.status === 404) continue;
            throw new Error(`HTTP ${watchRes.status}`);
          }
          const { sources, subtitles } = parseOppaiWatchPage(watchRes.text, { supportsDash: deps.supportsDash });
          if (sources.length) return { status: 'ok', sources, subtitles };
        } catch (e) {
          failures += 1;
          lastErr = e;
        }
      }

      if (failures && failures === exact.slice(0, 2).length) {
        throw lastErr instanceof Error ? lastErr : new Error('oppaistream resolve failed');
      }
      return { status: 'empty' };
    },
  };
}

/** Production instance: routes via shared directRequestFull (native desktop UA or LocalServer/web proxy). */
export const vaultOppaiProvider: VaultProvider = createOppaiProvider({
  supportsDash: Platform.OS === 'android',
  request: (url, opts) =>
    directRequestFull(url, {
      method: opts?.method ?? 'GET',
      headers: opts?.headers,
      body: opts?.body,
      timeoutMs: FETCH_TIMEOUT_MS,
    }),
});
