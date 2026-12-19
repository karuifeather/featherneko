import {
  aesCbcDecrypt,
  base64ToBytes,
  bytesToUtf8,
  pbkdf2Sha256,
  runFlixCloudWasmDecrypt,
  sha256,
  sha256Hex,
  utf8ToBytes,
} from '@/utils/direct/crypto';
import { directFetchJson, directFetchText } from '@/utils/direct/http';
import {
  buildAnimeTitles,
} from '@/utils/direct/match';
import { getShowMatch, setShowMatch, showMiss } from '@/utils/direct/showMatchCache';
import type {
  DirectContext,
  DirectProviderModule,
  DirectStream,
  DirectSubtitle,
} from '@/utils/direct/types';

const BASE = 'https://reanime.to';
const FLIX = 'https://flixcloud.cc';

interface ReanimeSearchRow {
  anime_id?: string;
  title?: { english?: string; romaji?: string } | string;
  cover_image?: { extra_large?: string; large?: string; medium?: string };
}

interface ReanimeDetail {
  anilist_id?: number;
  mal_id?: number;
  title?: { english?: string; romaji?: string } | string;
}

interface ReanimeSeries {
  animeId: string;
  title: string;
}

function deriveFields(seed: string) {
  let first = seed;
  for (let i = 0; i < 3; i++) first = sha256Hex(`${first}${i}`);
  let second = first;
  for (let i = 0; i < 3; i++) second = sha256Hex(`${second}${i}`);
  return {
    keyField: `kf_${first.slice(8, 16)}`,
    ivField: `ivf_${first.slice(16, 24)}`,
    containerName: `cd_${first.slice(24, 32)}`,
    arrayName: `ad_${first.slice(32, 40)}`,
    objectName: `od_${first.slice(40, 48)}`,
    tokenField: `${first.slice(48, 64)}_${first.slice(56, 64)}`,
    keyFrag2Field: `${second.slice(0, 16)}_${second.slice(16, 24)}`,
  };
}

function extractSsrObj(html: string): string {
  const m = html.match(/\{type:"data",data:(\{)/);
  if (!m || m.index == null) throw new Error('FlixCloud SSR data block not found');
  const start = m.index + m[0].length - 1;
  let depth = 0;
  for (let i = start; i < html.length; i++) {
    if (html[i] === '{') depth += 1;
    else if (html[i] === '}') {
      depth -= 1;
      if (depth === 0) return html.slice(start, i + 1);
    }
  }
  throw new Error('FlixCloud SSR brace matching failed');
}

function parseJsLiteral(source: string): unknown {
  let idx = 0;
  const n = source.length;
  const ws = () => {
    while (idx < n && /\s/.test(source[idx])) idx += 1;
  };
  const dq = () => {
    let out = '';
    idx += 1;
    while (idx < n && source[idx] !== '"') {
      if (source[idx] === '\\') {
        idx += 1;
        const map: Record<string, string> = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\' };
        out += map[source[idx]] ?? source[idx];
      } else {
        out += source[idx];
      }
      idx += 1;
    }
    idx += 1;
    return out;
  };
  const sq = () => {
    let out = '';
    idx += 1;
    while (idx < n && source[idx] !== "'") {
      if (source[idx] === '\\') {
        idx += 1;
        const map: Record<string, string> = { n: '\n', t: '\t', r: '\r', "'": "'", '\\': '\\' };
        out += map[source[idx]] ?? source[idx];
      } else {
        out += source[idx];
      }
      idx += 1;
    }
    idx += 1;
    return out;
  };
  const key = (): string => {
    ws();
    if (source[idx] === '"') return dq();
    if (source[idx] === "'") return sq();
    const m = source.slice(idx).match(/^[a-zA-Z_$][a-zA-Z0-9_$]*/);
    if (!m) throw new Error('Bad JS key');
    idx += m[0].length;
    return m[0];
  };
  const obj = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    idx += 1;
    ws();
    while (idx < n && source[idx] !== '}') {
      if (source[idx] === ',') {
        idx += 1;
        ws();
        continue;
      }
      const k = key();
      ws();
      idx += 1; // ':'
      out[k] = val();
      ws();
    }
    idx += 1;
    return out;
  };
  const arr = (): unknown[] => {
    const out: unknown[] = [];
    idx += 1;
    ws();
    while (idx < n && source[idx] !== ']') {
      if (source[idx] === ',') {
        idx += 1;
        ws();
        continue;
      }
      out.push(val());
      ws();
    }
    idx += 1;
    return out;
  };
  const val = (): unknown => {
    ws();
    const ch = source[idx];
    if (ch === '{') return obj();
    if (ch === '[') return arr();
    if (ch === '"') return dq();
    if (ch === "'") return sq();
    for (const [lit, v] of [
      ['true', true],
      ['false', false],
      ['null', null],
      ['undefined', undefined],
      ['!0', true],
      ['!1', false],
    ] as const) {
      if (source.startsWith(lit, idx)) {
        idx += lit.length;
        return v;
      }
    }
    const numM = source.slice(idx).match(/^-?[\d.]+(?:[eE][+-]?\d+)?/);
    if (numM) {
      idx += numM[0].length;
      return parseFloat(numM[0]);
    }
    throw new Error('Unexpected JS literal token');
  };
  return val();
}

async function extractFlixCloud(embedHtml: string, referer: string) {
  const data = parseJsLiteral(extractSsrObj(embedHtml)) as Record<string, unknown>;
  const seed = String(data.obfuscation_seed ?? '');
  if (!seed) throw new Error('FlixCloud obfuscation_seed missing');
  const fields = deriveFields(seed);

  const cryptoData = data.obfuscated_crypto_data as Record<string, Record<string, Record<string, Record<string, string>>[]>>;
  const obj = cryptoData?.[fields.containerName]?.[fields.arrayName]?.[0]?.[fields.objectName];
  if (!obj) throw new Error('FlixCloud crypto container missing');

  const fragment = base64ToBytes(obj[fields.keyField] ?? '');
  const iv = base64ToBytes(obj[fields.ivField] ?? '');
  const keyFragment = base64ToBytes(String(data[fields.keyFrag2Field] ?? ''));
  const token = String(data[fields.tokenField] ?? '');
  const wasmPayload = base64ToBytes(String(data.w_payload ?? ''));
  if (!fragment.length || !iv.length || !keyFragment.length || !token || !wasmPayload.length) {
    throw new Error('FlixCloud crypto fields incomplete');
  }

  const tokenData = await directFetchJson<Record<string, string>>(`${FLIX}/api/m3u8/${token}`, {
    Referer: referer,
  });
  const videoBytes = base64ToBytes(tokenData[sha256Hex(`${token}vid`).slice(0, 10)] ?? '');
  const tokenBytes = base64ToBytes(tokenData[sha256Hex(`${token}key`).slice(0, 10)] ?? '');
  const seedNumber = parseInt(seed.slice(0, 8), 16);

  const wasmOut = runFlixCloudWasmDecrypt(wasmPayload, fragment, keyFragment, tokenBytes, seedNumber);
  const material = pbkdf2Sha256(wasmOut, seed, 1000, 32);
  const seedBytes = utf8ToBytes(seed);
  const derived = new Uint8Array(material.length);
  for (let i = 0; i < material.length; i++) {
    derived[i] = material[i] ^ (seedBytes[i % seedBytes.length] & 255);
  }
  const aesKey = sha256(derived);
  const plain = aesCbcDecrypt(aesKey, iv, videoBytes);
  const url = bytesToUtf8(plain).trim().replace(/\0+$/, '');
  if (!url.startsWith('http')) throw new Error('FlixCloud decrypted invalid stream URL');

  const rawSubs = Array.isArray(data.subtitles)
    ? (data.subtitles as { url?: string; file?: string; label?: string; lang?: string }[])
    : [];
  const seenPaths = new Set<string>();
  const subtitles: DirectSubtitle[] = [];
  for (const s of rawSubs) {
    const subUrl = String(s.url || s.file || '');
    if (!subUrl) continue;
    // The same file is served from several mirror hosts; keep the first of each path.
    const pathKey = subUrl.replace(/^https?:\/\/[^/]+/i, '');
    if (seenPaths.has(pathKey)) continue;
    seenPaths.add(pathKey);
    const file = pathKey.split('?')[0].split('/').pop() ?? '';
    const ext = (file.match(/\.([a-z0-9]+)$/i)?.[1] ?? 'vtt').toLowerCase();
    const lang = s.lang || (/_([a-z]{2,3})(?:_\d+)?\.[a-z0-9]+$/i.exec(file)?.[1] ?? 'en');
    const variant = /_(\d+)\.[a-z0-9]+$/i.exec(file)?.[1];
    const base = s.label || (/^(en|eng)$/i.test(lang) ? 'English' : lang.toUpperCase());
    subtitles.push({
      url: subUrl,
      label: s.label ? s.label : variant ? `${base} (${ext.toUpperCase()} ${variant})` : base,
      srclang: /^eng$/i.test(lang) ? 'en' : lang,
      format: ext === 'ass' || ext === 'ssa' || ext === 'srt' ? ext : 'vtt',
    });
  }
  // Prefer the plain SRT as the auto-selected track (styled ASS tracks are often signs-only).
  const preferred = subtitles.find((x) => x.format === 'srt') ?? subtitles[0];
  if (preferred) preferred.default = true;

  return { url, subtitles };
}

function coverAnilistId(cover?: ReanimeSearchRow['cover_image']): number | null {
  if (!cover) return null;
  for (const url of [cover.extra_large, cover.large, cover.medium]) {
    const m = url?.match(/anilist\.co\/.*\/bx(\d+)-/);
    if (m) return parseInt(m[1], 10);
  }
  return null;
}

function seriesTitle(title: ReanimeSearchRow['title'], fallback: string): string {
  if (title && typeof title === 'object') {
    return title.english || title.romaji || fallback;
  }
  return fallback;
}

async function resolveSeries(anilistId: number, ctx: DirectContext): Promise<ReanimeSeries> {
  const key = `np:reanime:${anilistId}`;
  const hit = await getShowMatch<ReanimeSeries>(key);
  if (hit) return hit;

  const queries = buildAnimeTitles(ctx.media, ctx.anizip).slice(0, 5);
  const batches = await Promise.all(
    queries.map((q) =>
      directFetchJson<{ results?: ReanimeSearchRow[] }>(
        `${BASE}/api/v1/search?q=${encodeURIComponent(q)}&limit=10`
      )
        .then((d) => d?.results ?? [])
        .catch(() => [] as ReanimeSearchRow[])
    )
  );

  const candidates = new Map<string, ReanimeSearchRow>();
  for (const batch of batches) {
    for (const r of batch) {
      if (r.anime_id && !candidates.has(r.anime_id)) candidates.set(r.anime_id, r);
    }
  }

  for (const [rid, r] of candidates.entries()) {
    if (coverAnilistId(r.cover_image) === anilistId) {
      const data = { animeId: rid, title: seriesTitle(r.title, rid) };
      await setShowMatch(key, data);
      return data;
    }
  }

  const needDetail = [...candidates.keys()].filter((rid) => !coverAnilistId(candidates.get(rid)?.cover_image));
  const details = await Promise.all(
    needDetail.map(async (rid) => ({
      rid,
      detail: await directFetchJson<ReanimeDetail>(`${BASE}/api/v1/anime/${rid}`).catch(() => null),
    }))
  );

  for (const { rid, detail } of details) {
    if (detail?.anilist_id === anilistId || (ctx.media.idMal && detail?.mal_id === ctx.media.idMal)) {
      const data = {
        animeId: rid,
        title: seriesTitle(detail.title, seriesTitle(candidates.get(rid)?.title, rid)),
      };
      await setShowMatch(key, data);
      return data;
    }
  }

  throw await showMiss(key, `No confirmed ReAnime match for AniList ${anilistId}`);
}

export const reanimeProvider: DirectProviderModule = {
  id: 'reanime',
  async watch(anilistId, audio, episode, ctx) {
    if (!ctx) throw new Error('ReAnime requires anime context');
    const series = await resolveSeries(anilistId, ctx);

    const [watchData, flixData] = await Promise.all([
      directFetchJson<{
        episode_links?: { $id?: string; serverName?: string; dataType?: string; dataLink?: string }[];
      }>(`${BASE}/api/watch/${series.animeId}/${episode}`).catch(() => null),
      directFetchJson<{
        success?: boolean;
        servers?: { $id?: string; serverName?: string; dataType?: string; dataLink?: string }[];
      }>(`${BASE}/api/flix/${anilistId}/${episode}`).catch(() => null),
    ]);

    const links = [...(watchData?.episode_links ?? [])];
    if (flixData?.success && Array.isArray(flixData.servers)) {
      const seenIds = new Set(links.map((s) => s.$id));
      for (const s of flixData.servers) {
        if (!seenIds.has(s.$id)) links.push(s);
      }
    }

    const audioTypes =
      audio === 'sub'
        ? ['sub', 's-sub']
        : audio === 'dub'
          ? ['dub', 's-dub']
          : ['sub', 's-sub', 'dub', 's-dub'];

    const order: Record<string, number> = { 'HD-2': 0, 'HD-1': 1 };
    const servers = links
      .filter((s) => s.dataLink && s.dataType && audioTypes.includes(s.dataType))
      .sort((a, b) => (order[a.serverName ?? ''] ?? 9) - (order[b.serverName ?? ''] ?? 9));

    if (!servers.length) {
      throw new Error(`No ${audio} servers on ReAnime for episode ${episode}`);
    }

    const decrypted = await Promise.all(
      servers.map(async (srv, i): Promise<DirectStream | null> => {
        try {
          const html = await directFetchText(srv.dataLink as string, { Referer: `${BASE}/` });
          const stream = await extractFlixCloud(html, `${BASE}/`);
          let referer = `${BASE}/`;
          try {
            const u = new URL(srv.dataLink as string);
            referer = `${u.protocol}//${u.host}/`;
          } catch {
            // Keep base referer
          }
          return {
            url: stream.url,
            type: 'hls',
            server: srv.serverName || 'ReAnime',
            audio: srv.dataType?.includes('dub') ? 'dub' : 'sub',
            embed: srv.dataLink,
            referer,
            subtitles: stream.subtitles,
            priority: servers.length - i,
            isActive: i === 0,
          };
        } catch {
          return null;
        }
      })
    );

    const out = decrypted.filter((s): s is DirectStream => s !== null);
    if (!out.length) throw new Error('ReAnime could not decrypt any stream');
    return out;
  },
};
