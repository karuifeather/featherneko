/** downloadHls against an in-memory expo-file-system mock. */
jest.mock('expo-file-system', () => {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const join = (parts: unknown[]) =>
    parts
      .map((p) => (typeof p === 'string' ? p : (p as { uri: string }).uri))
      .map((p, i) => (i === 0 ? p.replace(/\/+$/, '') : p.replace(/^\/+|\/+$/g, '')))
      .join('/');
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get exists() {
      return dirs.has(this.uri) || [...files.keys()].some((k) => k.startsWith(`${this.uri}/`));
    }
    get size() {
      let n = 0;
      for (const [k, v] of files) if (k.startsWith(`${this.uri}/`)) n += v.length;
      return n;
    }
    create() {
      dirs.add(this.uri);
    }
    delete() {
      dirs.delete(this.uri);
      for (const k of [...files.keys()]) if (k.startsWith(`${this.uri}/`)) files.delete(k);
    }
  }
  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get exists() {
      return files.has(this.uri);
    }
    get size() {
      return files.get(this.uri)?.length ?? 0;
    }
    textSync() {
      return files.get(this.uri) ?? '';
    }
    async text() {
      return this.textSync();
    }
    write(content: string) {
      files.set(this.uri, content);
    }
    delete() {
      files.delete(this.uri);
    }
    rename(name: string) {
      const v = files.get(this.uri);
      files.delete(this.uri);
      const next = `${this.uri.slice(0, this.uri.lastIndexOf('/'))}/${name}`;
      files.set(next, v ?? '');
      this.uri = next;
    }
    static failing = new Set<string>();
    static requested: string[] = [];
    static downloadFileAsync = jest.fn(async (url: string, dest: File, opts?: { signal?: AbortSignal }) => {
      if (opts?.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      File.requested.push(url);
      if (File.failing.has(url)) throw new Error('Unable to download a file: response has status: 403');
      files.set(dest.uri, `data:${url}`);
      return dest;
    });
  }
  return {
    File,
    Directory,
    Paths: { document: { uri: 'file:///docs/' }, availableDiskSpace: 10 * 1024 ** 3 },
    __files: files,
  };
});

jest.mock('@/utils/direct/http', () => ({ directFetchText: jest.fn() }));

import { downloadHls, HLS_ENTRY_FILE } from '@/downloads/hlsDownloader';
import { UnsupportedHlsError } from '@/downloads/hlsPlaylist';

const fs = jest.requireMock('expo-file-system') as {
  File: { failing: Set<string>; requested: string[] };
  __files: Map<string, string>;
};

const MASTER = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480',
  '480/index.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1920x1080',
  '1080/index.m3u8',
].join('\n');
const MEDIA = [
  '#EXTM3U',
  '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
  '#EXTINF:5,',
  'a.ts',
  '#EXTINF:5,',
  'b.ts',
  '#EXT-X-ENDLIST',
].join('\n');

function texts(map: Record<string, string>) {
  return jest.fn(async (url: string) => {
    if (!(url in map)) throw new Error(`HTTP 404 fetching ${url}`);
    return map[url];
  });
}

const base = 'https://cdn.test/ep/master.m3u8';
const dirPrefix = 'file:///docs/downloads/d1';

beforeEach(() => {
  fs.__files.clear();
  fs.File.failing.clear();
  fs.File.requested.length = 0;
});

it('downloads the picked variant and writes a local playlist', async () => {
  const fetchText = texts({ [base]: MASTER, 'https://cdn.test/ep/480/index.m3u8': MEDIA });
  const progress: number[] = [];
  const res = await downloadHls({
    url: base,
    headers: { Referer: 'https://site/' },
    quality: '480p',
    dirName: 'd1',
    signal: new AbortController().signal,
    onProgress: ({ done }) => progress.push(done),
    fetchText,
  });
  expect(res.entryFile).toBe(HLS_ENTRY_FILE);
  expect(res.height).toBe(480);
  expect(fs.File.requested.sort()).toEqual([
    'https://cdn.test/ep/480/a.ts',
    'https://cdn.test/ep/480/b.ts',
    'https://cdn.test/ep/480/key.bin',
  ]);
  const playlist = fs.__files.get(`${dirPrefix}/${HLS_ENTRY_FILE}`)!;
  expect(playlist).toContain('URI="key_0.key"');
  expect(playlist).toContain('seg_00002.ts');
  expect(progress[progress.length - 1]).toBe(3);
  expect([...fs.__files.keys()].some((k) => k.endsWith('.part'))).toBe(false);
});

it('skips files already on disk when resumed', async () => {
  const fetchText = texts({ [base]: MEDIA });
  const opts = { url: base, headers: {}, dirName: 'd1', signal: new AbortController().signal, onProgress: () => {}, fetchText };
  fs.File.failing.add('https://cdn.test/ep/b.ts');
  await expect(downloadHls(opts)).rejects.toThrow('403');
  expect(fs.__files.has(`${dirPrefix}/${HLS_ENTRY_FILE}`)).toBe(false);
  fs.File.failing.clear();
  fs.File.requested.length = 0;
  await downloadHls(opts);
  expect(fs.File.requested).toEqual(['https://cdn.test/ep/b.ts']);
  expect(fs.__files.has(`${dirPrefix}/${HLS_ENTRY_FILE}`)).toBe(true);
});

it('stops when aborted', async () => {
  const ctrl = new AbortController();
  ctrl.abort();
  await expect(
    downloadHls({ url: base, headers: {}, dirName: 'd1', signal: ctrl.signal, onProgress: () => {}, fetchText: texts({ [base]: MEDIA }) })
  ).rejects.toMatchObject({ name: 'AbortError' });
});

it('refuses masters with separate audio renditions', async () => {
  const master = `${MASTER}\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="ja",URI="audio.m3u8"`;
  await expect(
    downloadHls({ url: base, headers: {}, dirName: 'd1', signal: new AbortController().signal, onProgress: () => {}, fetchText: texts({ [base]: master }) })
  ).rejects.toBeInstanceOf(UnsupportedHlsError);
});
