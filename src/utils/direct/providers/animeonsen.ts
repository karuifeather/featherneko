import { base64ToBytes, bytesToUtf8 } from '@/utils/direct/crypto';
import { directFetchJson, directPostJson, directRequestFull } from '@/utils/direct/http';
import {
  attr,
  buildAnimeTitles,
  diceCoeff,
  expectedEpisodeCount,
  norm,
} from '@/utils/direct/match';
import { getShowMatch, setShowMatch, showMiss } from '@/utils/direct/showMatchCache';
import type {
  DirectContext,
  DirectProviderModule,
  DirectStream,
  DirectSubtitle,
} from '@/utils/direct/types';

const SITE = 'https://www.animeonsen.xyz';

interface AoSession {
  token: string;
  apiOrigin: string;
  searchOrigin: string;
  searchToken: string;
}

interface AoHit {
  content_id?: string;
  content_title?: string;
  content_title_en?: string;
  content_title_jp?: string;
}

interface AoSeries {
  contentId: string;
  title: string;
  isMovie: boolean;
}

let cachedSession: AoSession | null = null;
let sessionPromise: Promise<AoSession> | null = null;

function metaContent(html: string, name: string): string {
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (attr(m[0], 'name').toLowerCase() === name.toLowerCase()) {
      return attr(m[0], 'content');
    }
  }
  return '';
}

function decodeSessionToken(cookie: string): string {
  const raw = decodeURIComponent(cookie);
  const decoded = bytesToUtf8(base64ToBytes(raw));
  const token = [...decoded].map((ch) => String.fromCharCode(ch.charCodeAt(0) + 1)).join('');
  if (!token || !/^[\x20-\x7e]+$/.test(token)) {
    throw new Error('AnimeOnsen returned invalid session token');
  }
  return token;
}

async function createSession(): Promise<AoSession> {
  const res = await directRequestFull(`${SITE}/`);
  if (res.status !== 200) throw new Error(`AnimeOnsen homepage HTTP ${res.status}`);

  let cookieVal = '';
  for (const sc of res.setCookies) {
    const m = sc.match(/(?:^|;\s*)ao\.session=([^;]+)/);
    if (m?.[1]) {
      cookieVal = m[1];
      break;
    }
  }
  const apiOrigin = metaContent(res.text, 'ao-api-origin');
  const searchOrigin = metaContent(res.text, 'ao-search-origin');
  const searchToken = metaContent(res.text, 'ao-search-token');
  if (!cookieVal || !apiOrigin || !searchOrigin || !searchToken) {
    throw new Error('AnimeOnsen session bootstrap data missing');
  }
  return {
    token: decodeSessionToken(cookieVal),
    apiOrigin: new URL(apiOrigin).origin,
    searchOrigin: new URL(searchOrigin).origin,
    searchToken,
  };
}

async function getSession(force = false): Promise<AoSession> {
  if (force) cachedSession = null;
  if (cachedSession) return cachedSession;
  if (!sessionPromise) {
    sessionPromise = createSession()
      .then((s) => {
        cachedSession = s;
        return s;
      })
      .finally(() => {
        sessionPromise = null;
      });
  }
  return sessionPromise;
}

async function apiJson<T>(path: string, retry = true): Promise<T> {
  const sess = await getSession();
  try {
    return await directFetchJson<T>(`${sess.apiOrigin}${path}`, {
      Authorization: `Bearer ${sess.token}`,
      Origin: SITE,
      Referer: `${SITE}/`,
    });
  } catch (err) {
    if (retry && /HTTP 40[13]/.test(String(err))) {
      await getSession(true);
      return apiJson<T>(path, false);
    }
    throw err;
  }
}

async function searchContent(query: string, retry = true): Promise<AoHit[]> {
  const sess = await getSession();
  try {
    const data = await directPostJson<{ results?: { hits?: AoHit[] }[] }>(
      `${sess.searchOrigin}/multi-search`,
      { queries: [{ indexUid: 'content', q: query, limit: 20 }] },
      {
        Authorization: `Bearer ${sess.searchToken}`,
        Origin: SITE,
        Referer: `${SITE}/`,
      }
    );
    return data?.results?.[0]?.hits ?? [];
  } catch (err) {
    if (retry && /HTTP 40[13]/.test(String(err))) {
      await getSession(true);
      return searchContent(query, false);
    }
    throw err;
  }
}

function titleScoreHit(titles: string[], hit: AoHit): number {
  const vals = [hit.content_title_en, hit.content_title, hit.content_title_jp];
  let best = 0;
  for (const t of titles) {
    for (const v of vals) {
      if (v && norm(t) && norm(v)) best = Math.max(best, diceCoeff(t, v));
    }
  }
  return best;
}

async function resolveSeries(anilistId: number, ctx: DirectContext): Promise<AoSeries> {
  const key = `np:animeonsen:${anilistId}`;
  const hit = await getShowMatch<AoSeries>(key);
  if (hit) return hit;

  const titles = buildAnimeTitles(ctx.media, ctx.anizip);
  const discovered = new Map<string, AoHit>();
  const batches = await Promise.all(
    titles.slice(0, 4).map((q) => searchContent(q).catch(() => [] as AoHit[]))
  );
  for (const batch of batches) {
    for (const c of batch) {
      if (c.content_id && !discovered.has(c.content_id)) discovered.set(c.content_id, c);
    }
  }

  const shortlist = [...discovered.values()]
    .map((c) => ({ c, s: titleScoreHit(titles, c) }))
    .filter((x) => x.s >= 0.42)
    .sort((a, b) => b.s - a.s)
    .slice(0, 10)
    .map((x) => x.c);

  const inspected = (
    await Promise.all(
      shortlist.map(async (c) => {
        if (!c.content_id) return null;
        try {
          const video = await apiJson<{
            metadata?: { mal_id?: number; total_episodes?: number; is_movie?: boolean };
          }>(`/v4/content/${encodeURIComponent(c.content_id)}/video/1`);
          const md = video?.metadata;
          if (!md) return null;
          return {
            contentId: c.content_id,
            title: c.content_title_en || c.content_title || '',
            malId: md.mal_id ? Number(md.mal_id) : null,
            episodeCount: md.total_episodes ? Number(md.total_episodes) : 0,
            isMovie: Boolean(md.is_movie),
            score: titleScoreHit(titles, c),
          };
        } catch {
          return null;
        }
      })
    )
  ).filter((x): x is NonNullable<typeof x> => x !== null);

  const expectedMal = ctx.media.idMal ?? null;
  const exact = expectedMal ? inspected.filter((c) => c.malId === expectedMal) : [];
  const pool = exact.length
    ? exact
    : inspected.filter((c) => !expectedMal || !c.malId);

  const expected = expectedEpisodeCount(ctx.media, ctx.anizip);
  const isMovieExpected = ctx.media.format === 'MOVIE';

  const valid = pool
    .filter((c) => c.isMovie === isMovieExpected && c.score >= 0.7)
    .filter((c) => !expected || expected < 6 || !c.episodeCount || c.episodeCount >= Math.ceil(expected * 0.8))
    .sort((a, b) => b.score - a.score);

  const selected = valid[0];
  if (!selected) throw await showMiss(key, `AnimeOnsen match not found for AniList ${anilistId}`);

  const data: AoSeries = {
    contentId: selected.contentId,
    title: selected.title,
    isMovie: selected.isMovie,
  };
  await setShowMatch(key, data);
  return data;
}

export const animeonsenProvider: DirectProviderModule = {
  id: 'animeonsen',
  async watch(anilistId, audio, episode, ctx) {
    if (audio === 'dub') throw new Error('AnimeOnsen only provides subtitled streams');
    if (!ctx) throw new Error('AnimeOnsen requires anime context');

    const series = await resolveSeries(anilistId, ctx);
    const episodesMap = await apiJson<Record<string, unknown>>(
      `/v4/content/${encodeURIComponent(series.contentId)}/episodes`
    );
    const sourceNum = Object.keys(episodesMap ?? {}).find((k) => parseInt(k, 10) === episode) ??
      (series.isMovie && episode === 1 ? '1' : null);

    if (!sourceNum) throw new Error(`AnimeOnsen episode ${episode} not found`);

    const video = await apiJson<{
      uri?: { stream?: string; subtitles?: Record<string, string> };
      metadata?: { subtitles?: Record<string, string> };
    }>(`/v4/content/${encodeURIComponent(series.contentId)}/video/${encodeURIComponent(sourceNum)}`);

    const streamUrl = video?.uri?.stream;
    if (!streamUrl) throw new Error(`AnimeOnsen has no stream for episode ${episode}`);

    const sess = await getSession();
    const headers = {
      Authorization: `Bearer ${sess.token}`,
      Origin: SITE,
      Referer: `${SITE}/`,
    };
    const subLabels = video?.metadata?.subtitles ?? {};
    const subtitles: DirectSubtitle[] = Object.entries(video?.uri?.subtitles ?? {}).map(
      ([lang, url]) => ({
        url,
        label: subLabels[lang] || lang,
        srclang: lang,
        default: lang === 'en-US',
        headers,
      })
    );

    const stream: DirectStream = {
      url: streamUrl,
      type: 'dash',
      server: 'AnimeOnsen',
      audio: 'sub',
      referer: `${SITE}/`,
      headers,
      subtitles,
      priority: 5,
      isActive: true,
    };
    return [stream];
  },
};
