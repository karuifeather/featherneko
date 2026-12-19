import { decryptString, encryptString, hashPin, randomHex } from '../crypto';

const rand = (n: number) => new Uint8Array(n).map((_, i) => (i * 7 + 3) & 255);

describe('vault crypto', () => {
  const key = randomHex(32, rand);

  it('round-trips unicode and hides plaintext', () => {
    const blob = encryptString(key, '{"t":"タイトル"}', rand);
    expect(blob).not.toContain('タイトル');
    expect(decryptString(key, blob)).toBe('{"t":"タイトル"}');
  });

  it('fails closed on wrong key or tampering', () => {
    const blob = encryptString(key, 'secret', rand);
    expect(decryptString(randomHex(32, (n) => new Uint8Array(n).fill(9)), blob)).toBeNull();
    const parts = blob.split('.');
    parts[3] = Buffer.from('xxxxxx').toString('base64');
    expect(decryptString(key, parts.join('.'))).toBeNull();
    expect(decryptString(key, 'garbage')).toBeNull();
  });

  it('hashPin is salted and deterministic', () => {
    expect(hashPin('1234', 'aa', 3)).toBe(hashPin('1234', 'aa', 3));
    expect(hashPin('1234', 'aa', 3)).not.toBe(hashPin('1234', 'bb', 3));
    expect(hashPin('1234', 'aa', 3)).not.toBe(hashPin('1235', 'aa', 3));
  });
});
