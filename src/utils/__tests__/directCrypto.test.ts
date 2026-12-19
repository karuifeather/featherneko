/**
 * Cross-verify pure TypeScript crypto primitives against Node's native crypto module.
 */

import * as nodeCrypto from 'crypto';
import {
  aesCbcDecrypt,
  aesGcmDecrypt,
  aesGcmEncrypt,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  bytesToUtf8,
  hmacSha256Hex,
  pbkdf2Sha256,
  sha256Hex,
  utf8ToBytes,
} from '../direct/crypto';

describe('direct crypto primitives', () => {
  it('matches Node SHA-256', () => {
    const msg = 'featherneko-direct-provider-test-123';
    const expected = nodeCrypto.createHash('sha256').update(msg).digest('hex');
    expect(sha256Hex(msg)).toBe(expected);
  });

  it('matches Node HMAC-SHA256', () => {
    const key = 'secret-mask-key-material-0123456789';
    const data = 'aa-boot:12345:mkissa:mkissa.to';
    const expected = nodeCrypto.createHmac('sha256', key).update(data).digest('hex');
    expect(hmacSha256Hex(key, data)).toBe(expected);
  });

  it('matches Node PBKDF2-HMAC-SHA256', () => {
    const pwd = utf8ToBytes('wasm-decrypted-seed');
    const salt = '0123456789abcdef';
    const expected = nodeCrypto.pbkdf2Sync(pwd, salt, 1000, 32, 'sha256').toString('hex');
    expect(bytesToHex(pbkdf2Sha256(pwd, salt, 1000, 32))).toBe(expected);
  });

  it('decrypts AES-256-CBC matching Node cipher', () => {
    const key = nodeCrypto.randomBytes(32);
    const iv = nodeCrypto.randomBytes(16);
    const plaintext = 'https://cdn.example.com/stream/master.m3u8?token=abc123';
    const cipher = nodeCrypto.createCipheriv('aes-256-cbc', key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);

    const decrypted = aesCbcDecrypt(new Uint8Array(key), new Uint8Array(iv), new Uint8Array(encrypted));
    expect(bytesToUtf8(decrypted)).toBe(plaintext);
  });

  it('encrypts and decrypts AES-256-GCM matching Node decipher', () => {
    const key = new Uint8Array(nodeCrypto.randomBytes(32));
    const iv = new Uint8Array(nodeCrypto.randomBytes(12));
    const plaintext = utf8ToBytes(JSON.stringify({ e: 123, b: '456', k: 'k7' }));

    const { ciphertext, tag } = aesGcmEncrypt(key, iv, plaintext);
    const roundTrip = aesGcmDecrypt(key, iv, ciphertext, tag);
    expect(bytesToUtf8(roundTrip)).toBe(bytesToUtf8(plaintext));

    const decipher = nodeCrypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const nodePlain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    expect(nodePlain).toBe(bytesToUtf8(plaintext));
  });

  it('round-trips base64 encoding/decoding', () => {
    const raw = utf8ToBytes('https://example.com/hls/master.m3u8');
    expect(bytesToUtf8(base64ToBytes(bytesToBase64(raw)))).toBe('https://example.com/hls/master.m3u8');
  });
});
