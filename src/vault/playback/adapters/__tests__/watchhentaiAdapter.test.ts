import { clearVaultCache } from '@/vault/memCache';
import {
  createWatchHentaiProvider,
  decodeWhMediaUrl,
  extractWatchHentaiPlayerUrl,
  parseWatchHentaiEpisodes,
  parseWatchHentaiPlayerPage,
  parseWatchHentaiSearch,
} from '../watchhentaiAdapter';

jest.mock('@/utils/direct/http', () => ({ directFetchText: jest.fn() }));
jest.mock('@/utils/localServer', () => ({ ensureLocalServerStarted: jest.fn() }));

function encodeWhMediaUrl(url: string, key = 13, mod = 17): string {
  const rev = Buffer.from(url, 'utf8').toString('base64').split('').reverse().join('');
  const out = Buffer.alloc(rev.length);
  for (let i = 0; i < rev.length; i++) out[i] = rev.charCodeAt(i) ^ ((key + (i % mod)) & 255);
  return out.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const SEARCH_HTML = `
<div class="search-page">
  <div id="archive-content" class="animation-2 items">
    <article id="post-101" class="item tvshows">
      <div class="poster"><div class="buttonyear"><span>2024</span></div><div class="buttonuncensured"></div></div>
      <a href="https://watchhentai.net/series/sample-show-id-01/"><div class="see play1"></div></a>
      <div class="data"><h3><a href="https://watchhentai.net/series/sample-show-id-01/">Sample Show</a></h3></div>
    </article>
    <article id="post-102" class="item tvshows">
      <div class="poster"><div class="buttonyear"><span>2022</span></div></div>
      <a href="https://watchhentai.net/series/other-title-id-01/"></a>
      <div class="data"><h3><a href="https://watchhentai.net/series/other-title-id-01/">Other Title &amp; Friends</a></h3></div>
    </article>
  </div>
  <div class="pagination"><span>Page 1 of 1</span></div>
</div>
<div class="sidebar">
  <article id="post-999"><a href="https://watchhentai.net/series/sidebar-noise/">Sidebar Noise</a></article>
</div>
`;

const SERIES_HTML = `
<ul class='episodios'>
  <li class='mark-1'>
    <a class='tv-ep-card-link' href='https://watchhentai.net/videos/sample-show-ep-1-preview/' title='Episode 1 (PREVIEW) Watch Hentai'>
      <div class='episodiotitle'><span class='eptitle'>Episode 1 (PREVIEW)</span></div>
    </a>
  </li>
  <li class='mark-1'>
    <a class='tv-ep-card-link' href='https://watchhentai.net/videos/sample-show-ep-1/' title='Episode 1 Watch Hentai'>
      <div class='episodiotitle'><span class='eptitle'>Episode 1</span></div>
    </a>
  </li>
  <li class='mark-2'>
    <a class='tv-ep-card-link' href='https://watchhentai.net/videos/sample-show-ep-2/' title='Episode 2 Watch Hentai'>
      <div class='episodiotitle'><span class='eptitle'>Episode 2</span></div>
    </a>
  </li>
</ul>
`;

const WATCH_HTML = `
<iframe class="metaframe rptss" id="search_iframe"
  data-primary-player-url="https://watchhentai.net/player/101/2/mp4/"
  data-alternate-player-url="https://watchhentai.net/player-alt/101/2/mp4/"></iframe>
<meta itemprop="contentUrl" content="https://watchhentai.net/player/101/2/mp4/" />
`;

const buildPlayerHtml = (urls: { url: string; label: string; type?: string }[], key = 13, mod = 17) => `
<script>
function whDecodeMediaUrl(s){s=s.replace(/-/g,"+").replace(/_/g,"/");while(s.length%4)s+="=";var x=atob(s),k=${key},r="";for(var i=0;i<x.length;i++){r+=String.fromCharCode(x.charCodeAt(i)^((k+i%${mod})&255));}return atob(r.split("").reverse().join(""));}
var whJwSources = ${JSON.stringify(
  urls.map((u) => ({ file: encodeWhMediaUrl(u.url, key, mod), type: u.type ?? 'video/mp4', label: u.label }))
)};
</script>
`;

describe('watchhentai vault adapter', () => {
  beforeEach(() => clearVaultCache());

  it('round-trips base64url XOR media encoding', () => {
    const raw = 'https://userfiles.net/files/S/sample/ep2_1080p.mp4';
    expect(decodeWhMediaUrl(encodeWhMediaUrl(raw))).toBe(raw);
    expect(decodeWhMediaUrl(encodeWhMediaUrl(raw, 21, 13), 21, 13)).toBe(raw);
    expect(decodeWhMediaUrl(raw)).toBe(raw);
    expect(decodeWhMediaUrl('not-valid')).toBeNull();
  });

  it('parses current search results and ignores sidebar and user-upload items', () => {
    const items = parseWatchHentaiSearch(SEARCH_HTML);
    expect(items).toEqual([
      {
        slug: 'sample-show-id-01',
        title: 'Sample Show',
        url: 'https://watchhentai.net/series/sample-show-id-01/',
        year: 2024,
        uncensored: true,
      },
      {
        slug: 'other-title-id-01',
        title: 'Other Title & Friends',
        url: 'https://watchhentai.net/series/other-title-id-01/',
        year: 2022,
        uncensored: false,
      },
    ]);

    const pornTab = SEARCH_HTML.replace('animation-2 items', 'animation-2 items items-porn');
    expect(parseWatchHentaiSearch(pornTab)).toEqual([]);
  });

  it('parses episodes and flags preview entries', () => {
    const eps = parseWatchHentaiEpisodes(SERIES_HTML);
    expect(eps).toHaveLength(3);
    expect(eps[0]).toMatchObject({ number: 1, isPreview: true, audio: 'sub' });
    expect(eps[1]).toMatchObject({ number: 1, isPreview: false, audio: 'sub' });
    expect(eps[2]).toMatchObject({ number: 2, isPreview: false, audio: 'sub' });
  });

  it('extracts player URL from data-primary-player-url, contentUrl, and legacy iframe src', () => {
    expect(extractWatchHentaiPlayerUrl(WATCH_HTML)).toBe('https://watchhentai.net/player/101/2/mp4/');
    expect(extractWatchHentaiPlayerUrl('<meta itemprop="contentUrl" content="https://watchhentai.net/player/9/1/mp4/">')).toBe(
      'https://watchhentai.net/player/9/1/mp4/'
    );
    expect(
      extractWatchHentaiPlayerUrl(`<iframe id="search_iframe" data-litespeed-src='https://watchhentai.net/jwplayer/?source=a&amp;id=9'></iframe>`)
    ).toBe('https://watchhentai.net/jwplayer/?source=a&id=9');
    expect(extractWatchHentaiPlayerUrl('<iframe src="about:blank"></iframe>')).toBeNull();
  });

  it('decodes whJwSources with custom XOR params and attaches Referer/Origin headers', () => {
    const html = buildPlayerHtml(
      [
        { url: 'https://cdn.example/ep2_1080p.mp4', label: '1080p' },
        { url: 'https://cdn.example/ep2_720p.m3u8', label: '720p', type: 'application/vnd.apple.mpegurl' },
      ],
      19,
      11
    );
    expect(parseWatchHentaiPlayerPage(html, 'https://watchhentai.net/player/101/2/mp4/')).toEqual([
      {
        url: 'https://cdn.example/ep2_1080p.mp4',
        type: 'mp4',
        label: 'WatchHentai · 1080p',
        audio: 'sub',
        headers: { Referer: 'https://watchhentai.net/', Origin: 'https://watchhentai.net' },
      },
      {
        url: 'https://cdn.example/ep2_720p.m3u8',
        type: 'hls',
        label: 'WatchHentai · 720p',
        audio: 'sub',
        headers: { Referer: 'https://watchhentai.net/', Origin: 'https://watchhentai.net' },
      },
    ]);
  });

  it('falls back to JSON-LD contentUrl when whJwSources is absent', () => {
    const html = `<script type="application/ld+json">{"contentUrl":"https://userfiles.net/a/b_720p.mp4"}</script>`;
    expect(parseWatchHentaiPlayerPage(html, 'https://watchhentai.net/player/1/1/mp4/')).toEqual([
      {
        url: 'https://userfiles.net/a/b_720p.mp4',
        type: 'mp4',
        label: 'WatchHentai · 720p',
        audio: 'sub',
        headers: { Referer: 'https://watchhentai.net/', Origin: 'https://watchhentai.net' },
      },
    ]);
  });

  it('resolves end-to-end, skips previews, caches series in memCache, and never logs', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation();
    const warn = jest.spyOn(console, 'warn').mockImplementation();
    const fetchText = jest.fn(async (url: string) => {
      if (url.includes('/?s=')) return SEARCH_HTML;
      if (url.includes('/series/sample-show-id-01/')) return SERIES_HTML;
      if (url.includes('/videos/sample-show-ep-1/')) return WATCH_HTML;
      if (url.includes('/videos/sample-show-ep-2/')) return WATCH_HTML;
      if (url.includes('/player/101/2/mp4/')) {
        return buildPlayerHtml([{ url: 'https://userfiles.net/ep_1080p.mp4', label: '1080p' }]);
      }
      throw new Error(`unexpected ${url}`);
    });
    const provider = createWatchHentaiProvider({ fetchText });

    const out1 = await provider.resolve(
      { anilistId: 42, titles: ['日本語タイトル', 'Sample Show'], episode: 1, seasonYear: 2024 },
      {}
    );
    expect(out1.status).toBe('ok');
    expect(fetchText).toHaveBeenCalledWith(
      'https://watchhentai.net/videos/sample-show-ep-1/',
      'https://watchhentai.net/series/sample-show-id-01/'
    );

    const callsAfterEp1 = fetchText.mock.calls.length;
    const out2 = await provider.resolve(
      { anilistId: 42, titles: ['Sample Show'], episode: 2, seasonYear: 2024 },
      {}
    );
    expect(out2.status).toBe('ok');
    // Series search + series page came from memCache (only watch + player fetched).
    expect(fetchText.mock.calls.length - callsAfterEp1).toBe(2);

    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    log.mockRestore();
    warn.mockRestore();
  });

  it('returns empty when only a preview exists or nothing matches, and throws when all searches fail', async () => {
    const previewOnly = `
      <ul class='episodios'>
        <li class='mark-1'><a href='https://watchhentai.net/videos/x/' title='Episode 1 (PREVIEW)'>Episode 1 (PREVIEW)</a></li>
      </ul>`;
    const p1 = createWatchHentaiProvider({
      fetchText: jest.fn(async (url: string) => (url.includes('/?s=') ? SEARCH_HTML : previewOnly)),
    });
    expect(await p1.resolve({ anilistId: 7, titles: ['Sample Show'], episode: 1 }, {})).toEqual({ status: 'empty' });

    const p2 = createWatchHentaiProvider({
      fetchText: jest.fn(async () => {
        throw new Error('offline');
      }),
    });
    await expect(p2.resolve({ anilistId: 8, titles: ['Sample Show'], episode: 1 }, {})).rejects.toThrow('offline');
  });
});
