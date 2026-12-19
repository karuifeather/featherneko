/**
 * Pure TypeScript crypto primitives (SHA-256, HMAC-SHA256, PBKDF2-HMAC-SHA256,
 * AES-128/256-CBC, AES-128/256-GCM, base64, and FlixCloud WASM bytecode transform).
 * Zero Node/WebCrypto dependencies — runs identically on Hermes, Web, and Jest.
 */

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function utf8ToBytes(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const encoded = unescape(encodeURIComponent(str));
  const out = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i++) out[i] = encoded.charCodeAt(i);
  return out;
}

export function bytesToUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  try {
    return decodeURIComponent(escape(s));
  } catch {
    return s;
  }
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/=]/g, '');
  const padLen = (4 - (clean.length % 4)) % 4;
  const padded = clean + '='.repeat(padLen);
  const out: number[] = [];
  for (let i = 0; i < padded.length; i += 4) {
    const c1 = B64_CHARS.indexOf(padded[i]);
    const c2 = B64_CHARS.indexOf(padded[i + 1]);
    const c3 = padded[i + 2] === '=' ? -1 : B64_CHARS.indexOf(padded[i + 2]);
    const c4 = padded[i + 3] === '=' ? -1 : B64_CHARS.indexOf(padded[i + 3]);
    if (c1 < 0 || c2 < 0) break;
    out.push(((c1 << 2) | (c2 >> 4)) & 0xff);
    if (c3 >= 0) {
      out.push((((c2 & 15) << 4) | (c3 >> 2)) & 0xff);
      if (c4 >= 0) {
        out.push((((c3 & 3) << 6) | c4) & 0xff);
      }
    }
  }
  return new Uint8Array(out);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    out += B64_CHARS[(b0 >> 2) & 63];
    out += B64_CHARS[((b0 & 3) << 4) | ((b1 >> 4) & 15)];
    out += has1 ? B64_CHARS[((b1 & 15) << 2) | ((b2 >> 6) & 3)] : '=';
    out += has2 ? B64_CHARS[b2 & 63] : '=';
  }
  return out;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256(input: Uint8Array | string): Uint8Array {
  const msg = typeof input === 'string' ? utf8ToBytes(input) : input;
  const bitLen = msg.length * 8;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

export function sha256Hex(input: Uint8Array | string): string {
  return bytesToHex(sha256(input));
}

export function hmacSha256(keyInput: Uint8Array | string, dataInput: Uint8Array | string): Uint8Array {
  let key = typeof keyInput === 'string' ? utf8ToBytes(keyInput) : keyInput;
  const data = typeof dataInput === 'string' ? utf8ToBytes(dataInput) : dataInput;
  if (key.length > 64) key = sha256(key);

  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    const k = i < key.length ? key[i] : 0;
    ipad[i] = k ^ 0x36;
    opad[i] = k ^ 0x5c;
  }

  const inner = new Uint8Array(64 + data.length);
  inner.set(ipad);
  inner.set(data, 64);
  const innerHash = sha256(inner);

  const outer = new Uint8Array(64 + 32);
  outer.set(opad);
  outer.set(innerHash, 64);
  return sha256(outer);
}

export function hmacSha256Hex(keyInput: Uint8Array | string, dataInput: Uint8Array | string): string {
  return bytesToHex(hmacSha256(keyInput, dataInput));
}

export function pbkdf2Sha256(
  password: Uint8Array | string,
  saltInput: Uint8Array | string,
  iterations: number,
  keyLen: number
): Uint8Array {
  const pwd = typeof password === 'string' ? utf8ToBytes(password) : password;
  const salt = typeof saltInput === 'string' ? utf8ToBytes(saltInput) : saltInput;
  const blocks = Math.ceil(keyLen / 32);
  const out = new Uint8Array(blocks * 32);

  for (let blockIdx = 1; blockIdx <= blocks; blockIdx++) {
    const blockInput = new Uint8Array(salt.length + 4);
    blockInput.set(salt);
    new DataView(blockInput.buffer).setUint32(salt.length, blockIdx, false);

    let u = hmacSha256(pwd, blockInput);
    const t = new Uint8Array(u);
    for (let iter = 1; iter < iterations; iter++) {
      u = hmacSha256(pwd, u);
      for (let j = 0; j < 32; j++) t[j] ^= u[j];
    }
    out.set(t, (blockIdx - 1) * 32);
  }

  return out.slice(0, keyLen);
}

function gfMul(a: number, b: number): number {
  let p = 0;
  let aa = a;
  let bb = b;
  for (let i = 0; i < 8; i++) {
    if (bb & 1) p ^= aa;
    const hi = aa & 0x80;
    aa = (aa << 1) & 0xff;
    if (hi) aa ^= 0x1b;
    bb >>= 1;
  }
  return p;
}

function gfPow(a: number, e: number): number {
  let r = 1;
  let aa = a;
  let ee = e;
  while (ee) {
    if (ee & 1) r = gfMul(r, aa);
    aa = gfMul(aa, aa);
    ee >>= 1;
  }
  return r;
}

const SBOX = new Uint8Array(256);
const INV_SBOX = new Uint8Array(256);
for (let a = 0; a < 256; a++) {
  const ia = a === 0 ? 0 : gfPow(a, 254);
  let y = 0;
  for (let i = 0; i < 8; i++) {
    const bit =
      ((ia >> i) & 1) ^
      ((ia >> ((i + 4) % 8)) & 1) ^
      ((ia >> ((i + 5) % 8)) & 1) ^
      ((ia >> ((i + 6) % 8)) & 1) ^
      ((ia >> ((i + 7) % 8)) & 1) ^
      ((0x63 >> i) & 1);
    y |= bit << i;
  }
  SBOX[a] = y;
  INV_SBOX[y] = a;
}

const RCON = new Uint8Array(11);
{
  let acc = 1;
  for (let i = 1; i < 11; i++) {
    RCON[i] = acc;
    acc = gfMul(acc, 2);
  }
}

function subWord(w: number): number {
  return (
    ((SBOX[(w >>> 24) & 0xff] << 24) |
      (SBOX[(w >>> 16) & 0xff] << 16) |
      (SBOX[(w >>> 8) & 0xff] << 8) |
      SBOX[w & 0xff]) >>>
    0
  );
}

function rotWord(w: number): number {
  return ((w << 8) | (w >>> 24)) >>> 0;
}

function keyExpansion(key: Uint8Array): Uint8Array[] {
  const nk = key.length / 4;
  const nr = nk + 6;
  const words = new Uint32Array(4 * (nr + 1));
  const keyView = new DataView(key.buffer, key.byteOffset, key.byteLength);
  for (let i = 0; i < nk; i++) {
    words[i] = keyView.getUint32(i * 4, false);
  }
  for (let i = nk; i < 4 * (nr + 1); i++) {
    let temp = words[i - 1];
    if (i % nk === 0) {
      temp = (subWord(rotWord(temp)) ^ (RCON[i / nk] << 24)) >>> 0;
    } else if (nk > 6 && i % nk === 4) {
      temp = subWord(temp);
    }
    words[i] = (words[i - nk] ^ temp) >>> 0;
  }
  const roundKeys: Uint8Array[] = [];
  for (let r = 0; r <= nr; r++) {
    const rk = new Uint8Array(16);
    const rkView = new DataView(rk.buffer);
    for (let k = 0; k < 4; k++) rkView.setUint32(k * 4, words[r * 4 + k], false);
    roundKeys.push(rk);
  }
  return roundKeys;
}

function aesEncryptBlock(block: Uint8Array, roundKeys: Uint8Array[]): Uint8Array {
  const s = new Uint8Array(block);
  for (let i = 0; i < 16; i++) s[i] ^= roundKeys[0][i];

  for (let rnd = 1; rnd < roundKeys.length - 1; rnd++) {
    for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];
    for (let r = 1; r < 4; r++) {
      const row = [s[r], s[r + 4], s[r + 8], s[r + 12]];
      for (let c = 0; c < 4; c++) s[r + 4 * c] = row[(c + r) % 4];
    }
    for (let c = 0; c < 4; c++) {
      const a0 = s[c * 4];
      const a1 = s[c * 4 + 1];
      const a2 = s[c * 4 + 2];
      const a3 = s[c * 4 + 3];
      s[c * 4] = gfMul(a0, 2) ^ gfMul(a1, 3) ^ a2 ^ a3;
      s[c * 4 + 1] = a0 ^ gfMul(a1, 2) ^ gfMul(a2, 3) ^ a3;
      s[c * 4 + 2] = a0 ^ a1 ^ gfMul(a2, 2) ^ gfMul(a3, 3);
      s[c * 4 + 3] = gfMul(a0, 3) ^ a1 ^ a2 ^ gfMul(a3, 2);
    }
    for (let i = 0; i < 16; i++) s[i] ^= roundKeys[rnd][i];
  }

  for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];
  for (let r = 1; r < 4; r++) {
    const row = [s[r], s[r + 4], s[r + 8], s[r + 12]];
    for (let c = 0; c < 4; c++) s[r + 4 * c] = row[(c + r) % 4];
  }
  for (let i = 0; i < 16; i++) s[i] ^= roundKeys[roundKeys.length - 1][i];
  return s;
}

function aesDecryptBlock(block: Uint8Array, roundKeys: Uint8Array[]): Uint8Array {
  const s = new Uint8Array(block);
  for (let i = 0; i < 16; i++) s[i] ^= roundKeys[roundKeys.length - 1][i];

  for (let rnd = roundKeys.length - 2; rnd >= 1; rnd--) {
    for (let r = 1; r < 4; r++) {
      const row = [s[r], s[r + 4], s[r + 8], s[r + 12]];
      for (let c = 0; c < 4; c++) s[r + 4 * c] = row[(c - r + 4) % 4];
    }
    for (let i = 0; i < 16; i++) s[i] = INV_SBOX[s[i]];
    for (let i = 0; i < 16; i++) s[i] ^= roundKeys[rnd][i];
    for (let c = 0; c < 4; c++) {
      const a0 = s[c * 4];
      const a1 = s[c * 4 + 1];
      const a2 = s[c * 4 + 2];
      const a3 = s[c * 4 + 3];
      s[c * 4] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9);
      s[c * 4 + 1] = gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13);
      s[c * 4 + 2] = gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11);
      s[c * 4 + 3] = gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14);
    }
  }

  for (let r = 1; r < 4; r++) {
    const row = [s[r], s[r + 4], s[r + 8], s[r + 12]];
    for (let c = 0; c < 4; c++) s[r + 4 * c] = row[(c - r + 4) % 4];
  }
  for (let i = 0; i < 16; i++) s[i] = INV_SBOX[s[i]];
  for (let i = 0; i < 16; i++) s[i] ^= roundKeys[0][i];
  return s;
}

export function aesCbcDecrypt(
  key: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
  stripPkcs7 = true
): Uint8Array {
  if (![16, 24, 32].includes(key.length) || iv.length !== 16 || !data.length || data.length % 16 !== 0) {
    throw new Error('Invalid AES-CBC input lengths');
  }
  const roundKeys = keyExpansion(key);
  const out = new Uint8Array(data.length);
  let prev = iv;
  for (let i = 0; i < data.length; i += 16) {
    const block = data.slice(i, i + 16);
    const dec = aesDecryptBlock(block, roundKeys);
    for (let j = 0; j < 16; j++) out[i + j] = dec[j] ^ prev[j];
    prev = block;
  }
  if (!stripPkcs7) return out;
  const pad = out[out.length - 1];
  if (pad >= 1 && pad <= 16) {
    let valid = true;
    for (let i = out.length - pad; i < out.length; i++) {
      if (out[i] !== pad) {
        valid = false;
        break;
      }
    }
    if (valid) return out.slice(0, out.length - pad);
  }
  return out;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let res = 0n;
  for (let i = 0; i < bytes.length; i++) {
    res = (res << 8n) | BigInt(bytes[i]);
  }
  return res;
}

function bigIntToBytes16(n: bigint): Uint8Array {
  const out = new Uint8Array(16);
  let v = n;
  for (let i = 15; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function gf128Mul(x: bigint, y: bigint): bigint {
  let z = 0n;
  let v = x;
  for (let i = 0; i < 128; i++) {
    if ((y >> BigInt(127 - i)) & 1n) z ^= v;
    const lsb = v & 1n;
    v >>= 1n;
    if (lsb) v ^= 0xe1000000000000000000000000000000n;
  }
  return z;
}

function ghash(h: Uint8Array, aad: Uint8Array, ct: Uint8Array): Uint8Array {
  const hInt = bytesToBigInt(h);
  const aadPad = (16 - (aad.length % 16)) % 16;
  const ctPad = (16 - (ct.length % 16)) % 16;
  const totalLen = aad.length + aadPad + ct.length + ctPad + 16;
  const data = new Uint8Array(totalLen);
  data.set(aad, 0);
  data.set(ct, aad.length + aadPad);
  const view = new DataView(data.buffer);
  view.setUint32(totalLen - 16, Math.floor((aad.length * 8) / 0x100000000), false);
  view.setUint32(totalLen - 12, (aad.length * 8) >>> 0, false);
  view.setUint32(totalLen - 8, Math.floor((ct.length * 8) / 0x100000000), false);
  view.setUint32(totalLen - 4, (ct.length * 8) >>> 0, false);

  let y = 0n;
  for (let i = 0; i < totalLen; i += 16) {
    y = gf128Mul(y ^ bytesToBigInt(data.slice(i, i + 16)), hInt);
  }
  return bigIntToBytes16(y);
}

function gctr(roundKeys: Uint8Array[], icb: Uint8Array, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length);
  const counter = new Uint8Array(icb);
  const view = new DataView(counter.buffer);
  for (let i = 0; i < data.length; i += 16) {
    const keystream = aesEncryptBlock(counter, roundKeys);
    const len = Math.min(16, data.length - i);
    for (let j = 0; j < len; j++) out[i + j] = data[i + j] ^ keystream[j];
    const nextCtr = (view.getUint32(12, false) + 1) >>> 0;
    view.setUint32(12, nextCtr, false);
  }
  return out;
}

export function aesGcmEncrypt(
  key: Uint8Array,
  iv: Uint8Array,
  plaintext: Uint8Array,
  aad = new Uint8Array(0)
): { ciphertext: Uint8Array; tag: Uint8Array } {
  const roundKeys = keyExpansion(key);
  const h = aesEncryptBlock(new Uint8Array(16), roundKeys);
  const j0 = new Uint8Array(16);
  j0.set(iv.slice(0, 12), 0);
  j0[15] = 1;
  const inc = new Uint8Array(j0);
  inc[15] = 2;
  const ciphertext = gctr(roundKeys, inc, plaintext);
  const s = ghash(h, aad, ciphertext);
  const e0 = aesEncryptBlock(j0, roundKeys);
  const tag = new Uint8Array(16);
  for (let i = 0; i < 16; i++) tag[i] = e0[i] ^ s[i];
  return { ciphertext, tag };
}

export function aesGcmDecrypt(
  key: Uint8Array,
  iv: Uint8Array,
  ciphertext: Uint8Array,
  tag: Uint8Array,
  aad = new Uint8Array(0)
): Uint8Array {
  const roundKeys = keyExpansion(key);
  const h = aesEncryptBlock(new Uint8Array(16), roundKeys);
  const j0 = new Uint8Array(16);
  j0.set(iv.slice(0, 12), 0);
  j0[15] = 1;
  const s = ghash(h, aad, ciphertext);
  const e0 = aesEncryptBlock(j0, roundKeys);
  let diff = 0;
  for (let i = 0; i < 16; i++) diff |= (e0[i] ^ s[i]) ^ tag[i];
  if (diff !== 0) throw new Error('AES-GCM tag mismatch');
  const inc = new Uint8Array(j0);
  inc[15] = 2;
  return gctr(roundKeys, inc, ciphertext);
}

function readLeb128(buf: Uint8Array, pos: number): [number, number] {
  let value = 0;
  let shift = 0;
  let p = pos;
  while (p < buf.length) {
    const byte = buf[p++];
    value |= (byte & 127) << shift;
    shift += 7;
    if ((byte & 128) === 0) return [value, p];
  }
  throw new Error('Unexpected EOF reading LEB128');
}

/** Interpret FlixCloud's WASM bytecode byte-transform function (ported from reanime.py). */
export function runFlixCloudWasmDecrypt(
  wasmBytes: Uint8Array,
  fragment: Uint8Array,
  keyFragment: Uint8Array,
  tokenBytes: Uint8Array,
  seedNumber: number
): Uint8Array {
  let pos = 8;
  while (pos < wasmBytes.length) {
    const section = wasmBytes[pos++];
    const [size, nextPos] = readLeb128(wasmBytes, pos);
    pos = nextPos;
    if (section === 10) {
      pos += 1;
      const [bodySize, bPos] = readLeb128(wasmBytes, pos);
      pos = bPos + bodySize;
      break;
    }
    pos += size;
  }

  const [funcSize, funcPos] = readLeb128(wasmBytes, pos);
  const body = wasmBytes.slice(funcPos, funcPos + funcSize);
  const xorEnd = [32, 2, 32, 5, 106, 45, 0, 0, 115, 33, 6];
  let found = -1;
  for (let i = 0; i <= body.length - xorEnd.length; i++) {
    let ok = true;
    for (let j = 0; j < xorEnd.length; j++) {
      if (body[i + j] !== xorEnd[j]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      found = i;
      break;
    }
  }
  if (found < 0) throw new Error('WASM transform start not found');

  const tStart = found + xorEnd.length;
  let tEnd = -1;
  let step = 36;
  for (let i = tStart; i < body.length - 4; i++) {
    if (body[i] === 32 && body[i + 1] === 5 && body[i + 2] === 65) {
      const [val, nxt] = readLeb128(body, i + 3);
      if (nxt < body.length && body[nxt] === 108) {
        tEnd = i;
        step = val;
        break;
      }
    }
  }
  if (tEnd < 0) throw new Error('WASM keystream not found');

  const code = body.slice(tStart, tEnd);
  const transform = (byte: number): number => {
    let local = byte & 255;
    const stack: number[] = [];
    let p = 0;
    while (p < code.length) {
      const op = code[p++];
      if (op === 32) {
        const [li, np] = readLeb128(code, p);
        p = np;
        stack.push(li === 6 ? local : 0);
      } else if (op === 33) {
        const [li, np] = readLeb128(code, p);
        p = np;
        const val = stack.pop() ?? 0;
        if (li === 6) local = val & 255;
      } else if (op === 65) {
        const [val, np] = readLeb128(code, p);
        p = np;
        stack.push(val);
      } else if ([106, 107, 113, 114, 115, 116, 118].includes(op)) {
        const right = stack.pop() ?? 0;
        const left = stack.pop() ?? 0;
        if (op === 106) stack.push((left + right) & 255);
        else if (op === 107) stack.push((left - right + 256) & 255);
        else if (op === 113) stack.push((left & right) & 255);
        else if (op === 114) stack.push((left | right) & 255);
        else if (op === 115) stack.push(left ^ (right & 255));
        else if (op === 116) stack.push((left << (right & 7)) & 255);
        else if (op === 118) stack.push((left >> (right & 7)) & 255);
      }
    }
    return local;
  };

  const out = new Uint8Array(fragment.length);
  for (let i = 0; i < fragment.length; i++) {
    const value = (fragment[i] ^ keyFragment[i] ^ tokenBytes[i]) & 255;
    out[i] = (transform(value) ^ ((i * step + seedNumber) & 255)) & 255;
  }
  return out;
}
