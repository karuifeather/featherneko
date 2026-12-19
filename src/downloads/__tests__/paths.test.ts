import {
  buildLocalUri,
  dirNameFor,
  downloadIdFor,
  extensionFromUrl,
  formatBytes,
  joinUri,
  subtitleFileName,
  videoFileNameFor,
} from '@/downloads/paths';

describe('download paths', () => {
  it('builds ids and safe folder names', () => {
    expect(downloadIdFor(5114, 3)).toBe('5114-3');
    expect(dirNameFor('a/b:c')).toBe('a_b_c');
  });
  it('joins URIs regardless of slashes', () => {
    expect(joinUri('file:///data/files/', '/downloads/', 'x')).toBe('file:///data/files/downloads/x');
    expect(buildLocalUri('file:///docs', '1-2', 'index.m3u8')).toBe('file:///docs/downloads/1-2/index.m3u8');
  });
  it('derives extensions and file names', () => {
    expect(extensionFromUrl('https://x/a/b.MKV?t=1', 'mp4')).toBe('mkv');
    expect(extensionFromUrl('https://x/a/b', 'ts')).toBe('ts');
    expect(extensionFromUrl('https://x/a/b.php-long-ext', 'ts')).toBe('ts');
    expect(videoFileNameFor('https://x/dl/file.mkv')).toBe('video.mkv');
    expect(videoFileNameFor('https://x/dl/download.php')).toBe('video.mp4');
    expect(subtitleFileName(0, 'https://x/en.srt')).toBe('sub_0.srt');
    expect(subtitleFileName(1, 'https://x/en', 'ass')).toBe('sub_1.ass');
  });
  it('formats bytes', () => {
    expect(formatBytes(0)).toBe('0 MB');
    expect(formatBytes(5 * 1024 ** 2)).toBe('5.0 MB');
    expect(formatBytes(1.5 * 1024 ** 3)).toBe('1.5 GB');
  });
});
