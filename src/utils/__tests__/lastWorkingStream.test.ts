import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  buildLastWorkingKey,
  clearLastWorking,
  DIRECT_MAX_AGE_MS,
  getLastWorking,
  setLastWorking,
  withWorkingSourceFirst,
} from '../lastWorkingStream';
import type { StreamResult } from '../streamingApi';

const result: StreamResult = {
  providerId: 'x',
  sources: [
    { url: 'https://a/1080.m3u8', quality: '1080p', isM3U8: true },
    { url: 'https://a/720.m3u8', quality: '720p', isM3U8: true },
    { url: 'https://a/360.m3u8', quality: '360p', isM3U8: true },
  ] as StreamResult['sources'],
};
const key = buildLastWorkingKey({ kind: 'direct', animeKey: '20', episode: 1, audio: 'sub' });

beforeEach(() => AsyncStorage.clear());

describe('lastWorkingStream', () => {
  it('moves the working source first and keeps the rest as fallbacks', () => {
    const out = withWorkingSourceFirst(result, 1);
    expect(out.sources.map((s) => s.quality)).toEqual(['720p', '1080p', '360p']);
    expect(withWorkingSourceFirst(result, 0)).toBe(result);
  });

  it('round-trips a direct result and clears it', async () => {
    await setLastWorking(key, { kind: 'direct', result, savedAt: Date.now() });
    const got = await getLastWorking(key);
    expect(got?.kind).toBe('direct');
    await clearLastWorking(key);
    expect(await getLastWorking(key)).toBeNull();
  });

  it('drops stale direct entries', async () => {
    await setLastWorking(key, { kind: 'direct', result, savedAt: Date.now() - DIRECT_MAX_AGE_MS - 1000 });
    expect(await getLastWorking(key)).toBeNull();
  });

  it('keys differ per episode, audio and engine kind', () => {
    const base = { animeKey: '20', episode: 1, audio: 'sub' as const };
    const k = (o: object) => buildLastWorkingKey({ kind: 'direct', ...base, ...o });
    expect(k({})).not.toBe(k({ episode: 2 }));
    expect(k({})).not.toBe(k({ audio: 'dub' }));
    expect(k({})).not.toBe(buildLastWorkingKey({ kind: 'torrent', ...base }));
  });
});
