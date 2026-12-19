import { directFetchJson, directPostJson } from '@/utils/direct/http';
import {
  buildAnimeTitles,
  diceCoeff,
} from '@/utils/direct/match';
import { getShowMatch, setShowMatch, showMiss } from '@/utils/direct/showMatchCache';
import type { DirectContext, DirectProviderModule, DirectStream } from '@/utils/direct/types';

const BASE = 'https://kaa.lt';
const HLS_BASE = 'https://hls.krussdomi.com/manifest';

interface KaaSearchHit {
  slug?: string;
  title?: string;
  title_en?: string;
  year?: number | string;
  type?: string;
  locales?: string[];
}

interface KaaSeries {
  slug: string;
  title: string;
  locales: string[];
  score: number;
}

interface KaaEpisodeItem {
  number: number;
  fullSlug: string;
}

function buildKaaQueries(titles: string[]): string[] {
  const queries: string[] = [];
  const seen = new Set<string>();
  const add = (q: string) => {
    if (q && !seen.has(q)) {
      seen.add(q);
      queries.push(q);
    }
  };

  for (const title of titles.slice(0, 4)) {
    if (/[\u3000-\u9fff\u4e00-\u9faf]/.test(title)) continue;
    const clean = title.replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (clean.length < 3) continue;
    const words = clean.split(' ').filter(Boolean);
    if (words.length <= 3) {
      add(clean);
    } else {
      add(words.slice(0, 2).join(' '));
      add(words.slice(0, 3).join(' '));
    }
  }
  return queries;
}

function scoreCandidate(
  candidate: KaaSearchHit,
  titles: string[],
  seasonYear?: number | null,
  anilistFormat?: string | null
): number {
  const titleEn = candidate.title_en ?? '';
  const titleJp = candidate.title ?? '';
  const kaaYear = Number(candidate.year) || 0;
  const kaaType = String(candidate.type ?? '').toLowerCase();

  let base = 0;
  for (const t of titles.slice(0, 3)) {
    if (/[\u3000-\u9fff\u4e00-\u9faf]/.test(t)) continue;
    base = Math.max(base, diceCoeff(t, titleEn), diceCoeff(t, titleJp));
  }

  let yearMult = 1.0;
  if (seasonYear && kaaYear) {
    const diff = Math.abs(seasonYear - kaaYear);
    if (diff === 0) yearMult = 1.2;
    else if (diff === 1) yearMult = 0.8;
    else yearMult = 0.5;
  }

  let typeMult = 1.0;
  const af = String(anilistFormat ?? '').toUpperCase();
  if (af === 'MOVIE' && kaaType !== 'movie') typeMult = 0.25;
  else if (af !== 'MOVIE' && kaaType === 'movie') typeMult = 0.25;
  else if (['OVA', 'ONA', 'SPECIAL'].includes(af) && kaaType === 'tv') typeMult = 0.5;
  else if (af === 'TV' && ['ova', 'special'].includes(kaaType)) typeMult = 0.5;

  return Math.min(1, base * yearMult) * typeMult;
}

async function resolveSeries(anilistId: number, ctx: DirectContext): Promise<KaaSeries> {
  const key = `np:kaa:${anilistId}`;
  const hit = await getShowMatch<KaaSeries>(key);
  if (hit) return hit;

  const titles = buildAnimeTitles(ctx.media, ctx.anizip);
  const queries = buildKaaQueries(titles);
  if (!queries.length) {
    throw await showMiss(key, `KAA: no usable search queries for AniList ${anilistId}`);
  }

  const all = new Map<string, KaaSearchHit>();
  const batches = await Promise.all(
    queries.map((q) =>
      directPostJson<{ result?: KaaSearchHit[] }>(`${BASE}/api/fsearch`, { page: 1, query: q })
        .then((d) => (Array.isArray(d?.result) ? d.result : []))
        .catch(() => [])
    )
  );
  for (const batch of batches) {
    for (const item of batch) {
      if (item.slug && !all.has(item.slug)) all.set(item.slug, item);
    }
  }

  const scored = [...all.values()]
    .map((c) => ({
      slug: c.slug ?? '',
      title: c.title_en || c.title || '',
      locales: Array.isArray(c.locales) ? c.locales : [],
      score: scoreCandidate(c, titles, ctx.media.seasonYear, ctx.media.format),
    }))
    .filter((c) => c.slug && c.score >= 0.6)
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  if (!best) throw await showMiss(key, `KAA: no confident match for AniList ${anilistId}`);

  await setShowMatch(key, best);
  return best;
}

async function fetchAllEpisodes(showSlug: string, showInfo: Record<string, unknown>): Promise<KaaEpisodeItem[]> {
  if (showInfo.type === 'movie') {
    const m = String(showInfo.watch_uri ?? '').match(/\/(ep-(\d+)-([a-f0-9]+))$/i);
    return m ? [{ number: 1, fullSlug: m[1] }] : [];
  }

  const first = await directFetchJson<{
    pages?: { eps?: number[] }[];
    result?: { episode_number?: number; slug?: string }[];
  }>(`${BASE}/api/show/${showSlug}/episodes?ep=1&lang=ja-JP`);

  const rows = [...(Array.isArray(first?.result) ? first.result : [])];
  const pages = Array.isArray(first?.pages) ? first.pages : [];
  if (pages.length > 1) {
    const rest = await Promise.all(
      pages.slice(1).map(async (pg) => {
        const startEp = pg.eps?.[0];
        if (!startEp) return [];
        const d = await directFetchJson<{ result?: { episode_number?: number; slug?: string }[] }>(
          `${BASE}/api/show/${showSlug}/episodes?ep=${startEp}&lang=ja-JP`
        ).catch(() => ({ result: [] }));
        return Array.isArray(d?.result) ? d.result : [];
      })
    );
    for (const batch of rest) rows.push(...batch);
  }

  return rows
    .filter((e) => typeof e.episode_number === 'number' && e.slug)
    .map((e) => ({
      number: e.episode_number as number,
      fullSlug: `ep-${e.episode_number}-${e.slug}`,
    }));
}

export const kaaProvider: DirectProviderModule = {
  id: 'kaa',
  async watch(anilistId, audio, episode, ctx) {
    if (!ctx) throw new Error('KAA requires anime context');
    const series = await resolveSeries(anilistId, ctx);
    const showInfo = await directFetchJson<Record<string, unknown>>(
      `${BASE}/api/show/${series.slug}`
    ).catch(() => ({} as Record<string, unknown>));

    const locales = Array.isArray(showInfo.locales) ? (showInfo.locales as string[]) : series.locales;
    const effectiveAudio: 'sub' | 'dub' = audio === 'dub' ? 'dub' : 'sub';
    if (effectiveAudio === 'dub' && !locales.includes('en-US')) {
      throw new Error(`KAA: no English dub for AniList ${anilistId}`);
    }

    const epMap = await fetchAllEpisodes(series.slug, showInfo);
    const found = epMap.find((e) => e.number === episode);
    if (!found) throw new Error(`KAA: episode ${episode} not found`);

    const epData = await directFetchJson<{ servers?: { src?: string; name?: string }[] }>(
      `${BASE}/api/show/${series.slug}/episode/${found.fullSlug}`
    );
    const servers = Array.isArray(epData?.servers) ? epData.servers : [];
    const streams: DirectStream[] = [];
    for (const s of servers) {
      const m = s.src?.match(/[?&]id=([^&]+)/);
      if (!m?.[1]) continue;
      streams.push({
        url: `${HLS_BASE}/${m[1]}/master.m3u8`,
        type: 'hls',
        server: s.name || 'KAA',
        audio: effectiveAudio,
        referer: 'https://krussdomi.com/',
        priority: 1,
        isActive: streams.length === 0,
      });
    }
    if (!streams.length) throw new Error(`KAA: no streams for episode ${episode}`);
    return streams;
  },
};
