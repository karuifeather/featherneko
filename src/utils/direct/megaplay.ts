/**
 * Shared MegaPlay embed extractor & AES-256-CBC decryptor (used by AniKoto & AniWaves).
 */

import { aesCbcDecrypt, base64ToBytes, bytesToUtf8, utf8ToBytes } from '@/utils/direct/crypto';
import { directFetchJson, directFetchText } from '@/utils/direct/http';
import { decodeEntities } from '@/utils/direct/match';
import type { DirectSubtitle } from '@/utils/direct/types';

export interface MegaPlayExtraction {
  origin: string;
  sources: { url: string; variant: string }[];
  tracks: { file?: string; label?: string; kind?: string; default?: boolean }[];
}

function decodeScriptString(value: string): string {
  return value.replace(/\\u([\dA-Fa-f]{4})|\\x([\dA-Fa-f]{2})|\\([\\'"bnfrtv0])/g, (_m, uni, hx, esc) => {
    if (uni) return String.fromCharCode(parseInt(uni, 16));
    if (hx) return String.fromCharCode(parseInt(hx, 16));
    const map: Record<string, string> = {
      b: '\b',
      n: '\n',
      f: '\f',
      r: '\r',
      t: '\t',
      v: '\v',
      '0': '\0',
    };
    return map[esc] ?? esc;
  });
}

function extractScriptStrings(script: string): string[] {
  const strings: string[] = [];
  let i = 0;
  const n = script.length;
  let prev = '';

  while (i < n) {
    const ch = script[i];
    const nxt = i + 1 < n ? script[i + 1] : '';
    if (ch === '/' && nxt === '/') {
      const j = script.indexOf('\n', i + 2);
      if (j < 0) break;
      i = j;
      continue;
    }
    if (ch === '/' && nxt === '*') {
      const j = script.indexOf('*/', i + 2);
      if (j < 0) break;
      i = j + 2;
      continue;
    }
    if (ch === '/' && /[=(:,[!&|?{};]/.test(prev)) {
      i += 1;
      let inClass = false;
      while (i < n) {
        if (script[i] === '\\') {
          i += 2;
          continue;
        }
        if (script[i] === '[') inClass = true;
        if (script[i] === ']') inClass = false;
        if (script[i] === '/' && !inClass) {
          i += 1;
          while (i < n && /[a-z]/i.test(script[i])) i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      const q = ch;
      let val = '';
      i += 1;
      while (i < n && script[i] !== q) {
        if (script[i] === '\\' && i + 1 < n) {
          val += script[i];
          i += 1;
        }
        val += script[i];
        i += 1;
      }
      strings.push(decodeScriptString(val));
      i += 1;
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < n && script[i] !== '`') {
        i += script[i] === '\\' ? 2 : 1;
      }
      i += 1;
      continue;
    }
    if (!/\s/.test(ch)) prev = ch;
    i += 1;
  }

  return [...new Set(strings)];
}

function decryptMegaPlayPayload(encValue: string | undefined, script: string): string | null {
  if (!encValue) return null;
  let encrypted: Uint8Array;
  try {
    encrypted = base64ToBytes(encValue);
  } catch {
    return null;
  }
  if (!encrypted.length || encrypted.length % 16 !== 0) return null;

  const allStrings = extractScriptStrings(script);
  const values = allStrings.filter((s) => {
    const len = utf8ToBytes(s).length;
    return len > 0 && len <= 32;
  });
  const ivs = values.filter((s) => utf8ToBytes(s).length === 16);

  for (const keyVal of values) {
    const rawKey = utf8ToBytes(keyVal);
    const key = new Uint8Array(32);
    key.set(rawKey.slice(0, 32));
    for (const ivVal of ivs) {
      try {
        const iv = utf8ToBytes(ivVal);
        const plain = aesCbcDecrypt(key, iv, encrypted);
        const data = JSON.parse(bytesToUtf8(plain)) as { file?: string; url?: string };
        const source = data?.file || data?.url;
        if (typeof source === 'string' && source) return source;
      } catch {
        // Try next candidate
      }
    }
  }
  return null;
}

export async function extractMegaPlayDetails(embedUrl: string): Promise<MegaPlayExtraction | null> {
  try {
    const parsed = new URL(embedUrl);
    const origin = `${parsed.protocol}//${parsed.host}`;
    const html = await directFetchText(embedUrl, { Referer: `${origin}/` });
    const idMatch = html.match(/data-id=["']([^"']+)["']/i);
    if (!idMatch?.[1]) return null;
    const fileId = idMatch[1];

    const scriptUrls: string[] = [];
    for (const sm of html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)) {
      const src = decodeEntities(sm[1]);
      if (src.startsWith('//')) scriptUrls.push(`${parsed.protocol}${src}`);
      else if (/^https?:\/\//i.test(src)) scriptUrls.push(src);
      else scriptUrls.push(new URL(src, `${origin}/`).href);
    }

    const scripts = await Promise.all(
      scriptUrls.map((u) => directFetchText(u, { Referer: embedUrl }).catch(() => null))
    );
    const script = scripts.find(
      (s): s is string => Boolean(s && /getSources/i.test(s) && /AES-CBC/i.test(s))
    );
    if (!script) return null;

    const routes = extractScriptStrings(script)
      .filter((s) => /^stream\/getSources[\w/-]*$/i.test(s))
      .sort((a, b) => a.length - b.length);
    const legacy = routes[0];
    const modern = routes.find((r) => r !== legacy && legacy && r.startsWith(legacy));
    if (!legacy && !modern) return null;

    const buildUrl = (path: string) => {
      const u = new URL(path.replace(/^\//, ''), `${origin}/`).href;
      const sep = u.includes('?') ? '&' : '?';
      return `${u}${sep}id=${encodeURIComponent(fileId)}&id=${encodeURIComponent(fileId)}`;
    };

    const reqHeaders = { Referer: embedUrl, 'X-Requested-With': 'XMLHttpRequest' };
    const fetchRoute = (route?: string) =>
      route
        ? directFetchJson<{
            sources?: { file?: string };
            enc?: string;
            tracks?: { file?: string; label?: string; kind?: string; default?: boolean }[];
          }>(buildUrl(route), reqHeaders).catch(() => null)
        : Promise.resolve(null);

    const [modernData, legacyData] = await Promise.all([fetchRoute(modern), fetchRoute(legacy)]);
    const modernUrl = modernData?.sources?.file;
    const legacyUrl =
      legacyData?.sources?.file || decryptMegaPlayPayload(legacyData?.enc, script);

    const sources: { url: string; variant: string }[] = [];
    const seen = new Set<string>();
    for (const [url, variant] of [
      [modernUrl, 'modern'],
      [legacyUrl, 'legacy'],
    ] as const) {
      if (url && !seen.has(url)) {
        seen.add(url);
        sources.push({ url: decodeEntities(url), variant });
      }
    }
    if (!sources.length) return null;

    const meta = modernData ?? legacyData ?? {};
    return {
      origin,
      sources,
      tracks: Array.isArray(meta.tracks) ? meta.tracks : [],
    };
  } catch {
    return null;
  }
}

const LANG_MAP: Record<string, string> = {
  en: 'en',
  english: 'en',
  ja: 'ja',
  japanese: 'ja',
  fr: 'fr',
  french: 'fr',
  de: 'de',
  german: 'de',
  es: 'es',
  spanish: 'es',
  pt: 'pt',
  portuguese: 'pt',
};

/**
 * Turn JW-style `tracks` into subtitles. Thumbnail-sprite tracks are skipped, and every entry gets
 * the embed origin as Referer because the subtitle CDNs answer 403 without it.
 */
export function tracksToSubtitles(
  tracks: { file?: string; label?: string; kind?: string; default?: boolean }[] | undefined,
  origin: string
): DirectSubtitle[] {
  const headers = { Referer: `${origin.replace(/\/+$/, '')}/` };
  const out: DirectSubtitle[] = [];
  for (const t of tracks ?? []) {
    if (!t?.file) continue;
    if (t.kind && t.kind !== 'captions' && t.kind !== 'subtitles') continue;
    const label = t.label || 'English';
    out.push({
      url: t.file,
      label,
      srclang: LANG_MAP[label.toLowerCase().split(' ')[0]] ?? 'en',
      default: Boolean(t.default),
      headers,
    });
  }
  return out;
}
