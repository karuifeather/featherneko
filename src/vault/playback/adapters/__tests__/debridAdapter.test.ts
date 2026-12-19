import { DebridClientError } from '@/utils/debrid/types';
import { createVaultDebridProvider, pickDebrid } from '../debridAdapter';

jest.mock('@/utils/realDebridClient', () => ({
  addMagnet: jest.fn(), getTorrentInfo: jest.fn(), isRetriableTorrentError: jest.fn(() => false),
  pickBestVideoFile: jest.fn(), pollUntilReady: jest.fn(), RD_USER_MESSAGES: {}, selectFiles: jest.fn(),
  unrestrictLink: jest.fn(), RealDebridError: class extends Error {},
}));
jest.mock('@/utils/debrid', () => ({
  ...jest.requireActual('@/utils/debrid/types'),
  resolveDebridMagnet: jest.fn(),
}));
jest.mock('../adultTorrentSearch', () => ({ searchSukebei: jest.fn() }));
jest.mock('@/utils/localServer', () => ({ ensureLocalServerStarted: jest.fn() }));

const tor = (title: string, hash: string, seeders = 10) => ({
  title, hash, magnet: `magnet:?xt=urn:btih:${hash}`, seeders, leechers: 0, size: '', date: '', provider: 'nyaa' as const,
});
const req = { anilistId: 1, titles: ['Some Title', 'Alt'], episode: 3 };
const withToken = { debridProvider: 'torbox' as const, debridTokens: { torbox: 'tk' } };

function make(settings: any, search: jest.Mock, resolveMagnet: jest.Mock) {
  return createVaultDebridProvider({ getSettings: () => settings, search, resolveMagnet });
}

describe('vault debrid provider', () => {
  it('unsupported without token (no search made)', async () => {
    const search = jest.fn();
    const out = await make({ debridTokens: {} }, search, jest.fn()).resolve(req, {});
    expect(out).toEqual({ status: 'unsupported' });
    expect(search).not.toHaveBeenCalled();
  });

  it('empty when no results', async () => {
    const out = await make(withToken, jest.fn(async () => []), jest.fn()).resolve(req, {});
    expect(out).toEqual({ status: 'empty' });
  });

  it('picks the episode-matching torrent over batch and returns a direct source', async () => {
    const search = jest.fn(async () => [
      tor('Some Title Batch 1080p', 'a', 500),
      tor('Some Title - 03 [1080p]', 'b', 5),
      tor('Some Title - 02 [1080p]', 'c', 50),
    ]);
    const resolveMagnet = jest.fn(async () => 'https://cdn/x.mp4');
    const out = await make(withToken, search, resolveMagnet).resolve(req, {});
    expect(resolveMagnet).toHaveBeenCalledWith('torbox', 'tk', expect.stringContaining('btih:b'), 3);
    expect(out).toEqual({
      status: 'ok',
      sources: [{ url: 'https://cdn/x.mp4', type: 'mp4', label: 'TorBox · 1080p', audio: 'sub' }],
    });
  });

  it('falls back to a batch when it is the only result', async () => {
    const resolveMagnet = jest.fn(async () => 'https://cdn/x.mp4');
    const out = await make(withToken, jest.fn(async () => [tor('Some Title Complete 720p', 'z')]), resolveMagnet).resolve(req, {});
    expect(out.status).toBe('ok');
  });

  it('tries next torrent on retriable error, throws on fatal error', async () => {
    const search = jest.fn(async () => [tor('Some Title - 03', 'a', 9), tor('Some Title - 03 v2', 'b', 5)]);
    const retriable = new DebridClientError('x', { provider: 'torbox', retriable: true });
    const rm = jest.fn().mockRejectedValueOnce(retriable).mockResolvedValueOnce('https://cdn/y.m3u8');
    const out = await make(withToken, search, rm).resolve(req, {});
    expect(rm).toHaveBeenCalledTimes(2);
    expect(out).toMatchObject({ status: 'ok', sources: [{ type: 'hls' }] });

    const fatal = new DebridClientError('bad key', { provider: 'torbox', isAuthError: true });
    await expect(make(withToken, search, jest.fn().mockRejectedValue(fatal)).resolve(req, {})).rejects.toBe(fatal);
  });

  it('throws when every search fails', async () => {
    await expect(make(withToken, jest.fn().mockRejectedValue(new Error('net')), jest.fn()).resolve(req, {})).rejects.toThrow('net');
  });

  it('pickDebrid prefers selected provider, falls back to any with a token, honours legacy RD token', () => {
    expect(pickDebrid({ debridProvider: 'alldebrid', debridTokens: { alldebrid: ' a ', torbox: 't' } })).toEqual({ id: 'alldebrid', token: 'a' });
    expect(pickDebrid({ debridProvider: 'alldebrid', debridTokens: { torbox: 't' } })).toEqual({ id: 'torbox', token: 't' });
    expect(pickDebrid({ realDebridApiToken: 'rd' })).toEqual({ id: 'realdebrid', token: 'rd' });
  });

  it('persists nothing and never logs', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation();
    const warn = jest.spyOn(console, 'warn').mockImplementation();
    const settings = JSON.parse(JSON.stringify(withToken));
    const before = JSON.stringify(settings);
    await make(settings, jest.fn(async () => [tor('Some Title - 03', 'a')]), jest.fn(async () => 'https://c/x.mp4')).resolve(req, {});
    expect(JSON.stringify(settings)).toBe(before);
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    log.mockRestore(); warn.mockRestore();
  });
});
