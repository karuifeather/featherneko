import { clearVaultCache } from '@/vault/memCache';
import {
  buildHStreamMedia,
  createHStreamProvider,
  parseHStreamSearch,
  parseHStreamWatchPage,
} from '../hstreamAdapter';

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('@/utils/direct/http', () => ({ directRequestFull: jest.fn() }));
jest.mock('@/utils/localServer', () => ({ ensureLocalServerStarted: jest.fn() }));

const SEARCH_HTML = `
<div wire:key="episode-2001">
  <div class="group"><a href="https://hstream.moe/hentai/sample-show-1">
    <img src="https://hstream.moe/p.webp" alt="Sample Show - 1" />
    <h3>Sample Show - 1</h3>
  </a></div>
</div>
<div wire:key="episode-2002">
  <div class="group"><a href="https://hstream.moe/hentai/sample-show-2">
    <img src="https://hstream.moe/p.webp" alt="Sample Show - 2" />
    <h3>Sample Show - 2</h3>
  </a></div>
</div>
`;

const WATCH_HTML = `
<input type="hidden" id="e_id" value="2002" />
<input type="hidden" name="_token" value="csrf123456" />
`;

describe('hstream vault adapter', () => {
  beforeEach(() => clearVaultCache());

  it('parses search cards and strips trailing episode numbers for title matching', () => {
    expect(parseHStreamSearch(SEARCH_HTML)).toEqual([
      {
        slug: 'sample-show-1',
        baseSlug: 'sample-show',
        seriesTitle: 'Sample Show',
        episode: 1,
        url: 'https://hstream.moe/hentai/sample-show-1',
      },
      {
        slug: 'sample-show-2',
        baseSlug: 'sample-show',
        seriesTitle: 'Sample Show',
        episode: 2,
        url: 'https://hstream.moe/hentai/sample-show-2',
      },
    ]);
  });

  it('extracts episode_id, CSRF token, and Cookie header from watch page', () => {
    const parsed = parseHStreamWatchPage(WATCH_HTML, [
      'XSRF-TOKEN=abc; Path=/; SameSite=Lax',
      'hstream_session=xyz; HttpOnly',
    ]);
    expect(parsed).toEqual({
      episodeId: '2002',
      csrfToken: 'csrf123456',
      cookieHeader: 'XSRF-TOKEN=abc; hstream_session=xyz',
    });
  });

  it('builds MP4 mirror + optional DASH sources and English VTT subtitles', () => {
    const api = {
      stream_url: '/S/sample/E02/',
      stream_domains: ['https://cdn1.test/', 'https://cdn2.test', 'https://cdn3.test'],
      interpolated_uhd: 0,
      extra_subtitles: [],
    };
    const web = buildHStreamMedia(api, { supportsDash: false });
    expect(web.sources).toEqual([
      { url: 'https://cdn1.test/S/sample/E02/x264.720p.mp4', type: 'mp4', label: 'HStream · 720p', audio: 'sub' },
      { url: 'https://cdn2.test/S/sample/E02/x264.720p.mp4', type: 'mp4', label: 'HStream · 720p (Mirror)', audio: 'sub' },
    ]);
    expect(web.subtitles).toEqual([
      { url: 'https://cdn1.test/S/sample/E02/eng.vtt', label: 'English', srclang: 'en', format: 'vtt', default: true },
    ]);

    const android = buildHStreamMedia({ ...api, interpolated_uhd: 1 }, { supportsDash: true });
    expect(android.sources.map((s) => s.label)).toEqual([
      'HStream · 720p',
      'HStream · 1080p',
      'HStream · 2160p',
      'HStream · 720p DASH',
      'HStream · 720p (Mirror)',
    ]);
  });

  it('resolves end-to-end forwarding CSRF token in header and body, caches search, never logs', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation();
    const warn = jest.spyOn(console, 'warn').mockImplementation();
    const request = jest.fn(async (url: string) => {
      if (url.includes('/search?')) return { status: 200, text: SEARCH_HTML, setCookies: [] };
      if (url.includes('/hentai/sample-show-')) {
        return {
          status: 200,
          text: WATCH_HTML,
          setCookies: ['hstream_session=sess; Path=/'],
        };
      }
      if (url.endsWith('/player/api')) {
        return {
          status: 200,
          text: JSON.stringify({ stream_url: 'S/sample/E02', stream_domains: ['https://cdn1.test'] }),
          setCookies: [],
        };
      }
      throw new Error(`unexpected ${url}`);
    });
    const provider = createHStreamProvider({ request, supportsDash: false });

    const out1 = await provider.resolve({ anilistId: 10, titles: ['Sample Show'], episode: 2 }, {});
    expect(out1.status).toBe('ok');
    expect(request).toHaveBeenCalledWith(
      'https://hstream.moe/player/api',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'X-CSRF-TOKEN': 'csrf123456', Cookie: 'hstream_session=sess' }),
        jsonBody: { episode_id: '2002', _token: 'csrf123456' },
      })
    );

    const calls = request.mock.calls.length;
    const out2 = await provider.resolve({ anilistId: 10, titles: ['Sample Show'], episode: 1 }, {});
    expect(out2.status).toBe('ok');
    // Search hit came from memCache (only watch + player/api called).
    expect(request.mock.calls.length - calls).toBe(2);

    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    log.mockRestore();
    warn.mockRestore();
  });

  it('throws when all search requests fail and returns empty on no match', async () => {
    const pErr = createHStreamProvider({
      request: jest.fn(async () => {
        throw new Error('net down');
      }),
    });
    await expect(pErr.resolve({ anilistId: 1, titles: ['Sample Show'], episode: 1 }, {})).rejects.toThrow('net down');

    const pEmpty = createHStreamProvider({
      request: jest.fn(async () => ({ status: 200, text: '<div>no results</div>', setCookies: [] })),
    });
    expect(await pEmpty.resolve({ anilistId: 2, titles: ['Sample Show'], episode: 1 }, {})).toEqual({ status: 'empty' });
  });
});
