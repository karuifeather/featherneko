/** Magnet / info-hash and HTML helpers shared across torrent indexers. */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const HEX_HASH_RE = /^[a-f0-9]{40}$/i;

/** Decode a 32-char base32 info-hash (magnet btih) to 40-char hex. */
export function base32HashToHex(encoded: string): string | null {
  const upper = encoded.toUpperCase();
  if (!/^[A-Z2-7]{32}$/.test(upper)) return null;

  let bits = '';
  for (const char of upper) {
    const val = BASE32_ALPHABET.indexOf(char);
    if (val < 0) return null;
    bits += val.toString(2).padStart(5, '0');
  }

  const hex = bits
    .slice(0, 160)
    .match(/.{4}/g)
    ?.map((nibble) => parseInt(nibble, 2).toString(16))
    .join('');

  return hex && hex.length === 40 ? hex.toLowerCase() : null;
}

export function extractHashFromMagnet(magnet: string): string | null {
  const hexMatch = magnet.match(/btih:([a-fA-F0-9]{40})/i);
  if (hexMatch) return hexMatch[1].toLowerCase();

  const b32Match = magnet.match(/btih:([a-zA-Z2-7]{32})/i);
  if (b32Match) return base32HashToHex(b32Match[1]);

  return null;
}

/** Extract a 40-char hex info-hash from a URL or attribute string (e.g. itorrents.org/torrent/<HASH>.torrent). */
export function extractHexHash(value: string): string | null {
  const match = value.match(/\b([a-fA-F0-9]{40})\b/);
  return match ? match[1].toLowerCase() : null;
}

/** Build a magnet URI from a 40-char hex info-hash and optional display title. */
export function buildMagnetUri(hash: string, title?: string): string {
  const normalized = hash.trim().toLowerCase();
  const base = `magnet:?xt=urn:btih:${normalized}`;
  if (!title?.trim()) return base;
  return `${base}&dn=${encodeURIComponent(title.trim())}`;
}

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = parseInt(code, 10);
      return Number.isFinite(n) ? String.fromCharCode(n) : '';
    });
}

export function stripHtmlTags(text: string): string {
  return decodeHtmlEntities(text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')).trim();
}
