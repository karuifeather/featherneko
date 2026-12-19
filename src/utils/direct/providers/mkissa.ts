import {
  aesCbcDecrypt,
  aesGcmDecrypt,
  aesGcmEncrypt,
  base64ToBytes,
  bytesToBase64,
  bytesToUtf8,
  hexToBytes,
  hmacSha256,
  hmacSha256Hex,
  sha256,
  sha256Hex,
  utf8ToBytes,
} from '@/utils/direct/crypto';
import { directFetchJson, directFetchText, directRequestFull } from '@/utils/direct/http';
import {
  buildAnimeTitles,
  decodeEntities,
  getDirectCache,
  norm,
  setDirectCache,
} from '@/utils/direct/match';
import { getShowMatch, setShowMatch, showMiss } from '@/utils/direct/showMatchCache';
import type { DirectContext, DirectProviderModule, DirectStream } from '@/utils/direct/types';

const REFERER = 'https://mkissa.to';
const API = 'https://api.mkissa.net';
const API_URL = `${API}/api`;
const CONTENT_LANE = 'k7';
const REFERER_HOST = 'mkissa.to';
const KEY_GROUP = 'mkissa';
const BOOT_EPOCH_MS = 604800000;
const BOOT_GRACE_MS = 86400000;
const AA_REQ_MS = 300000;
const WATCH_TTL_MS = 3 * 60 * 60 * 1000;

const HEX_TABLE: Record<string, string> = {
  '79': 'A', '7a': 'B', '7b': 'C', '7c': 'D', '7d': 'E', '7e': 'F',
  '7f': 'G', '70': 'H', '71': 'I', '72': 'J', '73': 'K', '74': 'L',
  '75': 'M', '76': 'N', '77': 'O', '68': 'P', '69': 'Q', '6a': 'R',
  '6b': 'S', '6c': 'T', '6d': 'U', '6e': 'V', '6f': 'W', '60': 'X',
  '61': 'Y', '62': 'Z', '59': 'a', '5a': 'b', '5b': 'c', '5c': 'd',
  '5d': 'e', '5e': 'f', '5f': 'g', '50': 'h', '51': 'i', '52': 'j',
  '53': 'k', '54': 'l', '55': 'm', '56': 'n', '57': 'o', '48': 'p',
  '49': 'q', '4a': 'r', '4b': 's', '4c': 't', '4d': 'u', '4e': 'v',
  '4f': 'w', '40': 'x', '41': 'y', '42': 'z', '08': '0', '09': '1',
  '0a': '2', '0b': '3', '0c': '4', '0d': '5', '0e': '6', '0f': '7',
  '00': '8', '01': '9', '15': '-', '16': '.', '67': '_', '46': '~',
  '02': ':', '17': '/', '07': '?', '1b': '#', '63': '[', '65': ']',
  '78': '@', '19': '!', '1c': '$', '1e': '&', '10': '(', '11': ')',
  '12': '*', '13': '+', '14': ',', '03': ';', '05': '=', '1d': '%',
};

interface CryptoConfig {
  scheme: 'fragments' | 'legacy';
  buildId: string;
  maskParts: string[];
  saltMul?: number;
  saltAdd?: number;
  fragMul?: number;
  fragAdd?: number;
  bootPrefix?: string;
  join?: string;
  parts?: string[];
  omitEmptyLane?: boolean;
  appUrl: string;
  sourceUrl: string;
}

interface MkissaShowEdge {
  _id: string;
  name?: string;
  englishName?: string;
  nativeName?: string;
  slugTime?: string;
  aniListId?: number | string;
}

let cryptoConfigCache: CryptoConfig | null = null;
const sessionCookies: Record<string, string> = {};

export function decodeMkissaHexUrl(hexVal: string): string {
  let out = '';
  for (let i = 0; i < hexVal.length; i += 2) {
    const pair = hexVal.slice(i, i + 2).toLowerCase();
    out += HEX_TABLE[pair] ?? pair;
  }
  return out;
}

function storeCookies(setCookies: string[]): void {
  for (const raw of setCookies) {
    const pair = raw.split(';')[0]?.trim() ?? '';
    const idx = pair.indexOf('=');
    if (idx > 0) {
      sessionCookies[pair.slice(0, idx)] = pair.slice(idx + 1);
    }
  }
}

function cookieHeader(): string {
  return Object.entries(sessionCookies)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function apiHeaders(buildId: string, extra?: Record<string, string>): Record<string, string> {
  const cookie = cookieHeader();
  return {
    Referer: `${REFERER}/`,
    Origin: REFERER,
    'x-build-id': buildId,
    ...(cookie ? { Cookie: cookie } : {}),
    ...(extra ?? {}),
  };
}

function evalFragmentCryptoChunk(chunk: string): Omit<CryptoConfig, 'appUrl' | 'sourceUrl'> | null {
  for (const match of chunk.matchAll(/\bsaltMul\s*:/g)) {
    const start = match.index ?? 0;
    const win = chunk.slice(Math.max(0, start - 4000), start + 4000);
    const nums: Record<string, number> = {};
    let ok = true;
    for (const k of ['saltMul', 'saltAdd', 'fragMul', 'fragAdd']) {
      const m = win.match(new RegExp(`\\b${k}\\s*:\\s*(-?\\d+(?:\\.\\d+)?)`));
      if (!m) {
        ok = false;
        break;
      }
      nums[k] = parseFloat(m[1]);
    }
    if (!ok) continue;

    const boot = win.match(/\bbootPrefix\s*:\s*"([^"]*)"/);
    const join = win.match(/\bjoin\s*:\s*"([^"]*)"/);
    const partsM = win.match(/\bparts\s*:\s*\[([^\]]*)\]/);
    if (!boot || !join || !partsM) continue;
    const parts = [...partsM[1].matchAll(/"([^"]+)"/g)].map((p) => p[1]);
    if (!parts.length) continue;

    let mask: string[] | null = null;
    for (const mm of chunk.slice(0, start).matchAll(/\[((?:\s*"[A-Za-z0-9+/=]{8,}"\s*,?)+)\s*\]/g)) {
      const strs = [...mm[1].matchAll(/"([A-Za-z0-9+/=]{8,})"/g)].map((s) => s[1]);
      if (strs.length >= 4) mask = strs.slice(0, 4);
    }
    if (!mask) continue;

    const bid =
      chunk.slice(0, start).match(/\?"(\d+)":""/)?.[1] ??
      win.match(/\?"(\d+)":""/)?.[1];
    if (!bid) continue;

    return {
      scheme: 'fragments',
      buildId: bid,
      maskParts: mask,
      saltMul: nums.saltMul,
      saltAdd: nums.saltAdd,
      fragMul: nums.fragMul,
      fragAdd: nums.fragAdd,
      bootPrefix: boot[1],
      join: join[1],
      parts,
      omitEmptyLane: /\bomitEmptyLane\s*:\s*(!0|true)/.test(win),
    };
  }
  return null;
}

function evalLegacyCryptoChunk(chunk: string): Omit<CryptoConfig, 'appUrl' | 'sourceUrl'> | null {
  const m = chunk.match(
    /const\s+[A-Za-z_$][\w$]*\s*=[^;]{0,220}?"(\d+)":"",\s*[A-Za-z_$][\w$]*=\[((?:"[^"]*",?\s*)+)\]/
  );
  if (!m) return null;
  const strings = [...m[2].matchAll(/"([^"]*)"/g)].map((s) => s[1]);
  if (strings.length < 4) return null;
  return {
    scheme: 'legacy',
    buildId: m[1],
    maskParts: strings.slice(0, 4),
  };
}

function chunkImports(itemUrl: string, text: string): string[] {
  const urls: string[] = [];
  for (const m of text.matchAll(/(?:import\(|from\s*)"([^"]+\.js)"/g)) {
    const v = m[1];
    if (v.startsWith('.') || v.startsWith('/')) {
      urls.push(new URL(v, itemUrl).href);
    }
  }
  for (const m of text.matchAll(/"(\.\.\/(?:chunks|nodes)\/[^"\n]+\.js)"/g)) {
    urls.push(new URL(m[1], itemUrl).href);
  }
  return [...new Set(urls)];
}

async function discoverCryptoConfig(force = false): Promise<CryptoConfig> {
  const entryRes = await directRequestFull(`${REFERER}/`);
  storeCookies(entryRes.setCookies);
  if (entryRes.status !== 200) throw new Error(`MKissa HTTP ${entryRes.status}`);

  const appM = entryRes.text.match(/(?:import\(|src=)"([^"]+\/_app\/immutable\/entry\/app\.[^"]+\.js)"/);
  if (!appM?.[1]) throw new Error('MKissa app entry not found');
  const appUrl = new URL(appM[1], REFERER).href;

  if (!force && cryptoConfigCache?.appUrl === appUrl) {
    return cryptoConfigCache;
  }

  const queue = [appUrl];
  const seen = new Set<string>();
  while (queue.length && seen.size < 120) {
    const batch = queue.splice(0, 12).filter((u) => {
      if (seen.has(u)) return false;
      seen.add(u);
      return true;
    });
    if (!batch.length) continue;
    const chunks = await Promise.all(
      batch.map(async (u) => ({
        url: u,
        text: await directFetchText(u, { Referer: `${REFERER}/` }).catch(() => null),
      }))
    );

    for (const item of chunks) {
      if (!item.text) continue;
      for (const nxt of chunkImports(item.url, item.text)) {
        if (!seen.has(nxt)) queue.push(nxt);
      }
      if (!/client-crypto|x-aa-boot|aaReq|partB/.test(item.text)) continue;
      const cfg = evalFragmentCryptoChunk(item.text) ?? evalLegacyCryptoChunk(item.text);
      if (cfg) {
        cryptoConfigCache = { ...cfg, appUrl, sourceUrl: item.url };
        return cryptoConfigCache;
      }
    }
  }
  throw new Error('MKissa crypto chunk not found');
}

function buildMask(config: CryptoConfig): Uint8Array {
  const bid = config.buildId;
  const out = new Uint8Array(32);
  if (config.scheme === 'fragments') {
    const salt = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      const code = bid ? bid.charCodeAt(i % bid.length) : 0;
      salt[i] = (code ^ (Math.trunc(i * (config.saltMul ?? 0) + (config.saltAdd ?? 0)) & 255)) & 255;
    }
    for (let i = 0; i < Math.min(4, config.maskParts.length); i++) {
      const part = base64ToBytes(config.maskParts[i]);
      for (let j = 0; j < 8; j++) {
        out[i * 8 + j] =
          (part[j] ^
            salt[i * 8 + j] ^
            (Math.trunc(i * (config.fragMul ?? 0) + j * (config.fragAdd ?? 0)) & 255)) &
          255;
      }
    }
    return out;
  }

  const seed = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    const code = bid ? bid.charCodeAt(i % bid.length) : 0;
    seed[i] = (code ^ ((i * 17 + 31) & 255)) & 255;
  }
  for (let i = 0; i < Math.min(4, config.maskParts.length); i++) {
    const part = base64ToBytes(config.maskParts[i]);
    for (let j = 0; j < 8; j++) {
      out[i * 8 + j] = (part[j] ^ seed[i * 8 + j] ^ ((i * 41 + j * 7) & 255)) & 255;
    }
  }
  return out;
}

function makeBootToken(config: CryptoConfig, epoch: number): string {
  const mask = buildMask(config);
  const prefix = config.bootPrefix || 'aa-boot:';
  const bid = config.buildId;
  const bootKey = hmacSha256(mask, `${prefix}${bid}`);
  if (config.scheme !== 'fragments') {
    return hmacSha256Hex(bootKey, `${bid}:${KEY_GROUP}:${REFERER_HOST}:${epoch}:${CONTENT_LANE}`);
  }
  const fields: Record<string, string> = {
    buildId: bid,
    group: KEY_GROUP,
    host: REFERER_HOST,
    epoch: String(epoch),
    lane: CONTENT_LANE,
  };
  const parts = (config.parts ?? []).filter((p) => !(config.omitEmptyLane && !fields[p]));
  return hmacSha256Hex(bootKey, parts.map((p) => fields[p] ?? '').join(config.join ?? ''));
}

async function getLaneKey(force = false) {
  const config = await discoverCryptoConfig(force);
  const now = Date.now();
  const epoch = Math.floor(now / BOOT_EPOCH_MS);
  const epochs = now - epoch * BOOT_EPOCH_MS < BOOT_GRACE_MS && epoch > 0 ? [epoch - 1, epoch] : [epoch];

  for (const ep of epochs) {
    const res = await directRequestFull(
      `${API}/client-crypto/v1/bootstrap?buildId=${encodeURIComponent(config.buildId)}&k=${encodeURIComponent(CONTENT_LANE)}`,
      {
        headers: {
          Referer: `${REFERER}/`,
          Origin: REFERER,
          'x-build-id': config.buildId,
          'x-aa-boot': makeBootToken(config, ep),
        },
      }
    );
    storeCookies(res.setCookies);
    if (res.status !== 200) continue;
    const data = JSON.parse(res.text) as { partB?: string; epoch?: number };
    if (!data.partB) continue;
    const enc = base64ToBytes(data.partB);
    const mask = buildMask(config);
    const key = new Uint8Array(32);
    for (let i = 0; i < 32; i++) key[i] = enc[i] ^ mask[i % mask.length];
    return { key, epoch: data.epoch ?? ep, buildId: config.buildId };
  }
  throw new Error('MKissa bootstrap failed');
}

function makeAaReq(key: Uint8Array, epoch: number, buildId: string, qh: string): string {
  const ts = Math.floor(Date.now() / AA_REQ_MS) * AA_REQ_MS;
  const payload = utf8ToBytes(JSON.stringify({ e: epoch, b: buildId, ts, qh, k: CONTENT_LANE }));
  const iv = sha256(`${epoch}:${buildId}:${qh}:${ts}:${CONTENT_LANE}`).slice(0, 12);
  const { ciphertext, tag } = aesGcmEncrypt(key, iv, payload);
  const out = new Uint8Array(1 + 12 + ciphertext.length + tag.length);
  out[0] = 1;
  out.set(iv, 1);
  out.set(ciphertext, 13);
  out.set(tag, 13 + ciphertext.length);
  return bytesToBase64(out);
}

function decryptTobeparsed(b64: string, key: Uint8Array): Record<string, unknown> {
  const buf = base64ToBytes(b64);
  if (!buf.length || buf[0] !== 1) throw new Error('Unsupported MKissa encryption version');
  const iv = buf.slice(1, 13);
  const ct = buf.slice(13, buf.length - 16);
  const tag = buf.slice(buf.length - 16);
  const plain = aesGcmDecrypt(key, iv, ct, tag);
  return JSON.parse(bytesToUtf8(plain)) as Record<string, unknown>;
}

const EPISODE_QUERY = `
query(
$showId: String!
$translationType: VaildTranslationTypeEnumType!
$episodeString: String!
) {
episode(
showId: $showId
translationType: $translationType
episodeString: $episodeString
) {
episodeString
uploadDate
sourceUrls
thumbnail
notes
episodeInfo { notes thumbnails description }
}
}
`;

async function apiPost(query: string, variables: Record<string, unknown>, buildId?: string, extensions?: Record<string, unknown>) {
  const bid = buildId ?? (await discoverCryptoConfig()).buildId;
  const res = await directRequestFull(API_URL, {
    method: 'POST',
    headers: apiHeaders(bid),
    jsonBody: extensions ? { query, variables, extensions } : { query, variables },
  });
  storeCookies(res.setCookies);
  if (res.status !== 200) throw new Error(`MKissa API POST ${res.status}`);
  const payload = JSON.parse(res.text) as { data?: Record<string, unknown>; errors?: { message?: string }[] };
  if (payload.errors?.length) {
    throw new Error(payload.errors.map((e) => e.message || 'GraphQL error').join(' · '));
  }
  return payload.data ?? {};
}

/** Adult (vault) lookups never touch the persistent show-match cache. */
const adultSeriesMemory = new Map<string, { showId: string; title: string }>();

async function resolveSeries(anilistId: number, ctx: DirectContext) {
  const adult = ctx.allowAdult === true;
  const key = `np:mkissa:${anilistId}`;
  const hit = adult ? adultSeriesMemory.get(key) ?? null : await getShowMatch<{ showId: string; title: string }>(key);
  if (hit) return hit;

  const titles = buildAnimeTitles(ctx.media, ctx.anizip).slice(0, 3);
  const gql =
    'query($search:SearchInput $limit:Int $page:Int $translationType:VaildTranslationTypeEnumType $countryOrigin:VaildCountryOriginEnumType)' +
    '{shows(search:$search limit:$limit page:$page translationType:$translationType countryOrigin:$countryOrigin)' +
    '{edges{_id name englishName nativeName slugTime aniListId}}}';

  const seen = new Set<string>();
  const results: MkissaShowEdge[] = [];
  for (const title of titles) {
    const data = await apiPost(gql, {
      search: { allowAdult: adult, allowUnknown: false, query: title },
      limit: 40,
      page: 1,
      translationType: 'sub',
      countryOrigin: 'ALL',
    }).catch(() => null);
    const edges = (data?.shows as { edges?: MkissaShowEdge[] } | undefined)?.edges ?? [];
    for (const e of edges) {
      if (e._id && !seen.has(e._id)) {
        seen.add(e._id);
        results.push(e);
      }
    }
  }

  const exact = results.find((r) => r.aniListId && Number(r.aniListId) === anilistId);
  const normalizedTargets = titles.map((t) => norm(t)).filter(Boolean);
  const best =
    exact ??
    results.find((r) =>
      [r.name, r.englishName, r.nativeName].some((n) => n && normalizedTargets.includes(norm(n)))
    ) ??
    results[0];

  if (!best?._id) {
    if (adult) throw new Error(`No MKissa match for AniList ${anilistId}`);
    throw await showMiss(key, `No MKissa match for AniList ${anilistId}`);
  }
  const out = { showId: best._id, title: best.englishName || best.name || best._id };
  if (adult) adultSeriesMemory.set(key, out);
  else await setShowMatch(key, out);
  return out;
}

async function extractClock(url: string): Promise<string | null> {
  const clockUrl = url.includes('/clock.json') ? url : url.replace('/clock', '/clock.json');
  const data = await directFetchJson<{ links?: { hls?: boolean; link?: string }[] }>(clockUrl, {
    Referer: 'https://allanime.day/player.html',
  }).catch(() => null);
  const links = Array.isArray(data?.links) ? data.links : [];
  const best = links.find((l) => l.hls && l.link) ?? links.find((l) => l.link);
  return best?.link ?? null;
}

async function extractUns(url: string): Promise<string | null> {
  try {
    const u = new URL(url);
    const vid = u.hash.replace(/^#/, '').split('&')[0];
    if (!vid) return null;
    const base = `${u.protocol}//${u.host}`;
    const hex = (
      await directFetchText(`${base}/api/v1/video?id=${encodeURIComponent(vid)}&w=1280&h=720&r=`, {
        Referer: `${base}/#${vid}`,
        Origin: base,
      })
    ).trim();
    if (!/^[0-9a-fA-F]+$/.test(hex)) return null;
    const plain = aesCbcDecrypt(
      utf8ToBytes('kiemtienmua911ca'),
      utf8ToBytes('1234567890oiuytr'),
      hexToBytes(hex)
    );
    const data = JSON.parse(bytesToUtf8(plain)) as { source?: string; cf?: string };
    return data.source || data.cf || null;
  } catch {
    return null;
  }
}

async function extractMp4Upload(embedId: string): Promise<string | null> {
  const html = await directFetchText(`https://www.mp4upload.com/embed-${embedId}.html`, {
    Referer: 'https://mp4upload.com/',
  }).catch(() => '');
  const m =
    html.match(/player\.src\s*\(\s*\{[^}]*\bsrc\s*:\s*"([^"]+)"/) ??
    html.match(/"file"\s*:\s*"(https?:[^"]+\.mp4[^"]*)"/) ??
    html.match(/\bsrc\s*:\s*"(https?:[^"]+\.mp4[^"]*)"/);
  return m?.[1]?.replace(/\\/g, '') ?? null;
}

export const mkissaProvider: DirectProviderModule = {
  id: 'mkissa',
  async watch(anilistId, audio, episode, ctx) {
    if (!ctx) throw new Error('MKissa requires anime context');
    const cacheKey = `np:mkissa-watch:${anilistId}:${audio}:${episode}`;
    const cached = getDirectCache<DirectStream[]>(cacheKey);
    if (cached) return cached;

    const series = await resolveSeries(anilistId, ctx);
    const lane = await getLaneKey();
    const digest = sha256Hex(EPISODE_QUERY);
    const extensions = {
      persistedQuery: { version: 1, sha256Hash: digest },
      k: CONTENT_LANE,
      aaReq: makeAaReq(lane.key, lane.epoch, lane.buildId, digest),
    };

    const audios: ('sub' | 'dub')[] = audio === 'all' ? ['sub', 'dub'] : [audio];
    const streams: DirectStream[] = [];

    for (const aud of audios) {
      const posted = await apiPost(
        EPISODE_QUERY,
        { showId: series.showId, translationType: aud, episodeString: String(episode) },
        lane.buildId,
        extensions
      ).catch(() => null);
      const data = posted?.tobeparsed
        ? decryptTobeparsed(String(posted.tobeparsed), lane.key)
        : posted;
      const sourceUrls =
        ((data?.episode as { sourceUrls?: { sourceUrl?: string; sourceName?: string; type?: string; priority?: number }[] } | undefined)
          ?.sourceUrls) ?? [];

      await Promise.all(
        sourceUrls.map(async (src) => {
          let rawUrl = src.sourceUrl ?? '';
          if (rawUrl.startsWith('--')) rawUrl = decodeMkissaHexUrl(rawUrl.slice(2));
          if (rawUrl.startsWith('/apivtwo/clock')) rawUrl = `https://allanime.day${rawUrl}`;

          let finalUrl: string | null = null;
          try {
            const u = new URL(rawUrl);
            const host = u.hostname.replace(/^www\./, '').toLowerCase();
            if (host === 'allanime.day' && /\/apivtwo\/clock/i.test(u.pathname)) {
              finalUrl = await extractClock(rawUrl);
            } else if (src.type === 'player') {
              finalUrl = rawUrl;
            } else if (host === 'mp4upload.com') {
              const idM = rawUrl.match(/embed-([a-zA-Z0-9]+)\.html/i);
              if (idM) finalUrl = await extractMp4Upload(idM[1]);
            } else if (host === 'uns.bio' || host.endsWith('.uns.bio')) {
              finalUrl = await extractUns(rawUrl);
            }
          } catch {
            // Ignore unparseable URL
          }

          if (!finalUrl) return;
          const clean = decodeEntities(finalUrl);
          streams.push({
            url: clean,
            type: clean.includes('.m3u8') ? 'hls' : clean.includes('.mp4') ? 'mp4' : 'hls',
            server: decodeEntities(src.sourceName || 'MKissa'),
            audio: aud,
            referer: `${REFERER}/`,
            priority: src.priority ?? 1,
            isActive: streams.length === 0,
          });
        })
      );
    }

    if (!streams.length) throw new Error(`MKissa found no streams for episode ${episode}`);
    setDirectCache(cacheKey, streams, WATCH_TTL_MS);
    return streams;
  },
};
