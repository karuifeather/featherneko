import { parseMasterPlaylist, resolvePlaylistUrl } from '../hlsQuality';

const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360
360/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"
720/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080
https://cdn.example.com/1080/index.m3u8
`;

describe('hlsQuality', () => {
  it('parses variants best-first and resolves urls', () => {
    const v = parseMasterPlaylist(master, 'https://a.com/x/master.m3u8?t=1');
    expect(v.map((q) => q.label)).toEqual(['1080p', '720p', '360p']);
    expect(v[0].url).toBe('https://cdn.example.com/1080/index.m3u8');
    expect(v[1].url).toBe('https://a.com/x/720/index.m3u8');
  });
  it('returns empty for media playlists', () => {
    expect(parseMasterPlaylist('#EXTM3U\n#EXTINF:4,\nseg.ts', 'https://a.com/p.m3u8')).toEqual([]);
  });
  it('falls back to bitrate label and dedupes heights', () => {
    const t = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\na.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=1x720\nb.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=9,RESOLUTION=1x720\nc.m3u8`;
    const v = parseMasterPlaylist(t, 'https://a.com/m.m3u8');
    expect(v.map((q) => q.label)).toEqual(['720p', '500 kbps']);
    expect(v[0].url).toBe('https://a.com/c.m3u8');
  });
  it('resolves relative refs', () => {
    expect(resolvePlaylistUrl('../b.m3u8', 'https://a.com/x/y/m.m3u8')).toBe('https://a.com/x/b.m3u8');
    expect(resolvePlaylistUrl('/r.m3u8', 'https://a.com/x/m.m3u8')).toBe('https://a.com/r.m3u8');
  });
});
