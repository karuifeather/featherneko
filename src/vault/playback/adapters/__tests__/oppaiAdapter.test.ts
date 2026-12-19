import { clearVaultCache } from '@/vault/memCache';
import { createOppaiProvider, parseOppaiSearch, parseOppaiWatchPage } from '../oppaiAdapter';

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('@/utils/direct/http', () => ({ directRequestFull: jest.fn() }));
jest.mock('@/utils/localServer', () => ({ ensureLocalServerStarted: jest.fn() }));

const SEARCH_HTML = `
<a href="https://oppai.stream/watch/Sample%20Show-2/from/search" class="episode" epid="2">
  <img class="cover" src="x.webp" alt="Sample Show" />
  <div class="s4 white bold episode-title">Sample Show</div>
</a>
<a href="/watch/Sample%20Show-1/from/search" class="episode" epid="1">
  <img class="cover" src="x.webp" alt="Sample Show" />
  <div class="s4 white bold episode-title">Sample Show</div>
</a>
`;

const WATCH_L2 = `
<script>
var storageBase = "https:\\/\\/cdn.oppai.test";
var folder = "studio/sample-show";
var layout = 2;
var resList = ["4k","1080","720"];
var lockedRes = "4k";
var ep = "2";
var res = "720-1,1080-1,4k-1";
</script>
`;

const WATCH_L1 = `
<script>
var storageBase = "https:\\/\\/cdn.oppai.test";
var folder = "Sample-Show-1";
var layout = 1;
var resList = ["4k"];
var lockedRes = "";
var ep = "1";
var res = "4k-2";
var sub = "https:\\/\\/cdn.oppai.test\\/Sample-Show-1\\/sub_en.vtt";
</script>
`;

describe('oppai vault adapter', () => {
  beforeEach(() => clearVaultCache());

  it('parses search cards and strips /from/... suffix', () => {
    expect(parseOppaiSearch(SEARCH_HTML)).toEqual([
      {
        url: 'https://oppai.stream/watch/Sample%20Show-2',
        title: 'Sample Show',
        slug: 'Sample Show',
        episode: 2,
      },
      {
        url: 'https://oppai.stream/watch/Sample%20Show-1',
        title: 'Sample Show',
        slug: 'Sample Show',
        episode: 1,
      },
    ]);
  });

  it('builds layout-2 HLS (and DASH on Android) while skipping locked resolution', () => {
    const web = parseOppaiWatchPage(WATCH_L2, { supportsDash: false });
    expect(web.sources).toEqual([
      { url: 'https://cdn.oppai.test/studio/sample-show/1080p/dash02/master.m3u8', type: 'hls', label: 'OppaiStream · 1080p', audio: 'sub' },
      { url: 'https://cdn.oppai.test/studio/sample-show/720p/dash02/master.m3u8', type: 'hls', label: 'OppaiStream · 720p', audio: 'sub' },
    ]);

    const android = parseOppaiWatchPage(WATCH_L2, { supportsDash: true });
    expect(android.sources.map((s) => `${s.label}:${s.type}`)).toEqual([
      'OppaiStream · 1080p:hls',
      'OppaiStream · 1080p DASH:dash',
      'OppaiStream · 720p:hls',
      'OppaiStream · 720p DASH:dash',
    ]);
  });

  it('builds layout-1 WebM/MP4 fallback and extracts VTT subtitles', () => {
    const l1 = parseOppaiWatchPage(WATCH_L1, { supportsDash: false });
    expect(l1.sources).toEqual([
      { url: 'https://cdn.oppai.test/Sample-Show-1/ep.webm', type: 'mp4', label: 'OppaiStream · WebM', audio: 'sub' },
    ]);
    expect(l1.subtitles).toEqual([
      { url: 'https://cdn.oppai.test/Sample-Show-1/sub_en.vtt', label: 'English', srclang: 'en', format: 'vtt', default: true },
    ]);
  });

  it('resolves end-to-end via form-encoded POST search, caches cards, and never logs', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation();
    const warn = jest.spyOn(console, 'warn').mockImplementation();
    const request = jest.fn(async (url: string) => {
      if (url.endsWith('/api/search.php')) return { status: 200, text: SEARCH_HTML, setCookies: [] };
      if (url.endsWith('/Sample%20Show-2')) return { status: 200, text: WATCH_L2, setCookies: [] };
      if (url.endsWith('/Sample%20Show-1')) return { status: 200, text: WATCH_L1, setCookies: [] };
      throw new Error(`unexpected ${url}`);
    });
    const provider = createOppaiProvider({ request, supportsDash: false });

    const out1 = await provider.resolve({ anilistId: 9, titles: ['Sample Show'], episode: 2 }, {});
    expect(out1.status).toBe('ok');
    expect(request).toHaveBeenCalledWith(
      'https://oppai.stream/api/search.php',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'Content-Type': 'application/x-www-form-urlencoded' }),
        body: expect.stringContaining('text=Sample+Show'),
      })
    );

    const calls = request.mock.calls.length;
    const out2 = await provider.resolve({ anilistId: 9, titles: ['Sample Show'], episode: 1 }, {});
    expect(out2.status).toBe('ok');
    expect(request.mock.calls.length - calls).toBe(1);

    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    log.mockRestore();
    warn.mockRestore();
  });
});
