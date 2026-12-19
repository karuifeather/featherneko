/** Pure crypto helpers: AES-256-GCM envelope + salted, iterated SHA-256 PIN hashing. */
import forge from './forge';

export type RandomBytes = (n: number) => Uint8Array;

function bytesToBinary(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return s;
}

export function randomHex(n: number, rand: RandomBytes): string {
  return forge.util.bytesToHex(bytesToBinary(rand(n)));
}

/** Output: `v1.<iv b64>.<tag b64>.<ciphertext b64>`. `keyHex` is 64 hex chars (256-bit). */
export function encryptString(keyHex: string, plaintext: string, rand: RandomBytes): string {
  const iv = bytesToBinary(rand(12));
  const cipher = forge.cipher.createCipher('AES-GCM', forge.util.hexToBytes(keyHex));
  cipher.start({ iv, tagLength: 128 });
  cipher.update(forge.util.createBuffer(forge.util.encodeUtf8(plaintext)));
  cipher.finish();
  const enc = forge.util.encode64;
  return ['v1', enc(iv), enc(cipher.mode.tag.getBytes()), enc(cipher.output.getBytes())].join('.');
}

/** Returns null on any failure (wrong key, tampering, malformed). */
export function decryptString(keyHex: string, blob: string): string | null {
  try {
    const [v, iv, tag, ct] = blob.split('.');
    if (v !== 'v1' || !iv || !tag || ct === undefined) return null;
    const dec = forge.util.decode64;
    const d = forge.cipher.createDecipher('AES-GCM', forge.util.hexToBytes(keyHex));
    d.start({ iv: dec(iv), tagLength: 128, tag: forge.util.createBuffer(dec(tag)) });
    d.update(forge.util.createBuffer(dec(ct)));
    if (!d.finish()) return null;
    return forge.util.decodeUtf8(d.output.getBytes());
  } catch {
    return null;
  }
}

export const PIN_ITERATIONS = 20000;

/** Salted, iterated SHA-256. Throttling (see lock.ts) is the real brute-force defence for short PINs. */
export function hashPin(pin: string, saltHex: string, iterations = PIN_ITERATIONS): string {
  let h = `${saltHex}:${pin}`;
  for (let i = 0; i < iterations; i++) {
    const md = forge.md.sha256.create();
    md.update(h + saltHex);
    h = md.digest().toHex();
  }
  return h;
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
