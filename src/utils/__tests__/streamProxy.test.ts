/**
 * Tests for stream-proxy helpers (M3U8 tag/segment rewriting and SSRF host validation).
 */

// eslint-disable-next-line @typescript-eslint/no-require-imports
const url = require('url');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const {
  isPrivateOrLocalHost,
  parseTargetUrlParam,
  rewriteM3u8,
  TORRENT_FETCH_HOSTS,
} = require('../../../scripts/stream-proxy.js');

describe('stream-proxy helpers', () => {
  it('rewrites M3U8 segments, sub-playlists, and URI attributes while preserving referer', () => {
    const body = [
      '#EXTM3U',
      '#EXT-X-KEY:METHOD=AES-128,URI="https://keys.test/k.bin"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="jpn",URI="audio/prog.m3u8"',
      'seg001.ts',
    ].join('\n');

    const rewritten = rewriteM3u8(
      body,
      'https://cdn.test/hls/master.m3u8',
      'http://localhost:3333/proxy?url=',
      '&referer=https%3A%2F%2Fanineko.to%2F'
    );

    expect(rewritten).toContain(
      'URI="http://localhost:3333/proxy?url=https%3A%2F%2Fkeys.test%2Fk.bin&referer=https%3A%2F%2Fanineko.to%2F"'
    );
    expect(rewritten).toContain(
      'URI="http://localhost:3333/proxy?url=https%3A%2F%2Fcdn.test%2Fhls%2Faudio%2Fprog.m3u8&referer=https%3A%2F%2Fanineko.to%2F"'
    );
    expect(rewritten).toContain(
      'http://localhost:3333/proxy?url=https%3A%2F%2Fcdn.test%2Fhls%2Fseg001.ts&referer=https%3A%2F%2Fanineko.to%2F'
    );
  });

  it('blocks private and loopback hosts for direct-fetch/proxy SSRF protection', () => {
    expect(isPrivateOrLocalHost('localhost')).toBe(true);
    expect(isPrivateOrLocalHost('127.0.0.1')).toBe(true);
    expect(isPrivateOrLocalHost('169.254.169.254')).toBe(true);
    expect(isPrivateOrLocalHost('10.0.0.5')).toBe(true);
    expect(isPrivateOrLocalHost('192.168.1.1')).toBe(true);
    expect(isPrivateOrLocalHost('172.16.0.1')).toBe(true);
    expect(isPrivateOrLocalHost('anineko.to')).toBe(false);
    expect(isPrivateOrLocalHost('kaa.lt')).toBe(false);
  });

  it('whitelists all implemented torrent provider domains', () => {
    expect(TORRENT_FETCH_HOSTS.has('nyaa.si')).toBe(true);
    expect(TORRENT_FETCH_HOSTS.has('subsplease.org')).toBe(true);
    expect(TORRENT_FETCH_HOSTS.has('kickasstorrents.to')).toBe(true);
    expect(TORRENT_FETCH_HOSTS.has('rutracker.org')).toBe(true);
  });

  it('does not double-decode signed URL tokens containing percent-encoded bytes', () => {
    const signedUpstream = 'https://cdn.example/video.mp4?sig=abc%2Bdef%2Fghi%3D&name=ep%201%ZZ';
    const requestPath = `/proxy?url=${encodeURIComponent(signedUpstream)}`;
    const parsed = url.parse(requestPath, true);

    expect(parseTargetUrlParam(parsed.query.url)).toBe(signedUpstream);
  });

  it('decodes doubly-encoded url parameters once cleanly', () => {
    const doubleEncoded = encodeURIComponent('https://cdn.example/video.mp4?sig=abc%2Bdef');
    expect(parseTargetUrlParam(doubleEncoded)).toBe('https://cdn.example/video.mp4?sig=abc%2Bdef');
    expect(() => parseTargetUrlParam('')).toThrow('Missing url query parameter');
  });
});
