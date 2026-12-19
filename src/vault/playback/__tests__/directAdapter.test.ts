import { adaptDirectProvider } from '../directAdapter';
import { getDirectProvider } from '@/utils/direct/providers';

jest.mock('@/utils/direct/providers', () => ({
  getDirectProvider: jest.fn(),
  getDirectProviderMeta: jest.fn(() => ({ name: 'Mock' })),
}));
jest.mock('@/utils/direct/race', () => ({ isPlayableDirectStream: (s: any) => s.type === 'hls' || s.type === 'mp4' }));

const req = { anilistId: 7, titles: ['A', 'B'], episode: 2 };

describe('adaptDirectProvider', () => {
  it('reports unsupported (no request made) when the provider has no adult catalogue', async () => {
    const watch = jest.fn();
    (getDirectProvider as jest.Mock).mockReturnValue({ watch });
    const p = adaptDirectProvider('anineko', { adult: false });
    expect(await p.resolve(req, {})).toEqual({ status: 'unsupported' });
    expect(watch).not.toHaveBeenCalled();
  });

  it('maps streams, headers and subtitles and passes allowAdult', async () => {
    const watch = jest.fn(async () => [
      { url: 'https://c/a.m3u8', type: 'hls', server: 'S', audio: 'sub', quality: '1080p', referer: 'https://r.to/', subtitles: [{ url: 'u', label: 'En', srclang: 'en' }] },
      { url: 'https://c/b', type: 'embed', server: 'E', audio: 'sub' },
    ]);
    (getDirectProvider as jest.Mock).mockReturnValue({ watch });
    const p = adaptDirectProvider('mkissa', { adult: true });
    const out = await p.resolve(req, {});
    expect(watch).toHaveBeenCalledWith(7, 'sub', 2, expect.objectContaining({ allowAdult: true }));
    expect(out).toMatchObject({ status: 'ok' });
    if (out.status !== 'ok') throw new Error();
    expect(out.sources).toEqual([
      { url: 'https://c/a.m3u8', type: 'hls', label: 'S · 1080p', audio: 'sub', headers: { Referer: 'https://r.to/', Origin: 'https://r.to' } },
    ]);
    expect(out.subtitles).toHaveLength(1);
  });

  it('empty when nothing playable', async () => {
    (getDirectProvider as jest.Mock).mockReturnValue({ watch: async () => [] });
    expect(await adaptDirectProvider('mkissa', { adult: true }).resolve(req, {})).toEqual({ status: 'empty' });
  });
});
