jest.mock('@/utils/streamingApi', () => ({
  createStreamingApi: jest.fn((opts: { adapterKey: string }) => ({ adapterKey: opts.adapterKey })),
}));

import { adapterKeyForEngine, buildStreamingApi, resolveActiveEngine } from '@/utils/streamingSetup';

describe('resolveActiveEngine', () => {
  it('honours override and explicit modes', () => {
    expect(resolveActiveEngine({ streamingMode: 'auto', effectiveDebridToken: 'x' }, 'direct')).toBe('direct');
    expect(resolveActiveEngine({ streamingMode: 'torrent' })).toBe('torrent');
    expect(resolveActiveEngine({ streamingMode: 'kuhi' })).toBe('kuhi');
  });
  it('auto prefers debrid, then a custom kuhi url, then direct', () => {
    expect(resolveActiveEngine({ streamingMode: 'auto', effectiveDebridToken: 'x', hasUserKuhiUrl: true })).toBe('debrid');
    expect(resolveActiveEngine({ streamingMode: 'auto', hasUserKuhiUrl: true })).toBe('kuhi');
    expect(resolveActiveEngine({ streamingMode: 'auto' })).toBe('direct');
  });
});

describe('adapterKeyForEngine / buildStreamingApi', () => {
  it('maps engines to adapter keys', () => {
    expect(adapterKeyForEngine('debrid', 'torbox')).toBe('torbox');
    expect(adapterKeyForEngine('torrent', 'realdebrid')).toBe('torrent');
    expect(adapterKeyForEngine('direct', 'realdebrid')).toBe('direct');
  });
  it('returns null for unconfigured engines', () => {
    expect(buildStreamingApi({ engine: 'debrid', debridProvider: 'realdebrid', debridToken: '' })).toBeNull();
    expect(buildStreamingApi({ engine: 'kuhi', debridProvider: 'realdebrid', debridToken: '', kuhiApiUrl: '' })).toBeNull();
    expect(buildStreamingApi({ engine: 'debrid', debridProvider: 'alldebrid', debridToken: 't' })).toEqual({
      adapterKey: 'alldebrid',
    });
  });
});
