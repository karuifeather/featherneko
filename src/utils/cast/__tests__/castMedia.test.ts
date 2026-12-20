import {
  buildCastMediaInfo,
  castContentType,
  castSubtitleTracks,
  castTrackIdForSubtitle,
  CAST_REASON,
  isCastableUrl,
} from "../castMedia";

const proxy = (inner: string, extra = "") =>
  `http://127.0.0.1:8765/proxy?url=${encodeURIComponent(inner)}${extra}`;

describe("isCastableUrl", () => {
  it("accepts plain https streams", () => {
    expect(isCastableUrl("https://cdn.example.com/ep1/master.m3u8")).toEqual({
      ok: true,
      url: "https://cdn.example.com/ep1/master.m3u8",
    });
  });

  it("rejects empty, non-http and embed sources", () => {
    expect(isCastableUrl("")).toEqual({
      ok: false,
      reason: CAST_REASON.invalid,
    });
    expect(isCastableUrl(null)).toEqual({
      ok: false,
      reason: CAST_REASON.invalid,
    });
    expect(isCastableUrl("content://foo/bar")).toEqual({
      ok: false,
      reason: CAST_REASON.invalid,
    });
    expect(isCastableUrl("https://x.com/e", null, "embed")).toEqual({
      ok: false,
      reason: CAST_REASON.embed,
    });
  });

  it("rejects downloaded files", () => {
    expect(isCastableUrl("file:///data/user/0/ep1.mp4")).toEqual({
      ok: false,
      reason: CAST_REASON.file,
    });
  });

  it("rejects torrent streams on the in-app server", () => {
    expect(isCastableUrl("http://127.0.0.1:8765/torrent/stream/abc/0")).toEqual(
      {
        ok: false,
        reason: CAST_REASON.torrent,
      },
    );
  });

  it("rejects other loopback URLs", () => {
    expect(isCastableUrl("http://localhost:3333/video.mp4").ok).toBe(false);
    expect(isCastableUrl("http://[::1]:3333/video.mp4").ok).toBe(false);
    expect(isCastableUrl("http://10.0.2.2:3333/video.mp4").ok).toBe(false);
  });

  it("unwraps a local proxy URL that carries no headers", () => {
    const inner = "https://cdn.example.com/ep1/master.m3u8?token=1&b=2";
    expect(isCastableUrl(proxy(inner))).toEqual({ ok: true, url: inner });
  });

  it("ignores a User-Agent-only proxy param", () => {
    const inner = "https://cdn.example.com/a.mp4";
    expect(isCastableUrl(proxy(inner, "&ua=Mozilla%2F5.0"))).toEqual({
      ok: true,
      url: inner,
    });
  });

  it("rejects a local proxy URL that injects Referer / Origin / auth", () => {
    const inner = "https://cdn.example.com/a.m3u8";
    for (const extra of [
      "&referer=https%3A%2F%2Fsite",
      "&origin=https%3A%2F%2Fsite",
      "&auth=Bearer%20x",
    ]) {
      expect(isCastableUrl(proxy(inner, extra))).toEqual({
        ok: false,
        reason: CAST_REASON.headers,
      });
    }
  });

  it("rejects a proxy wrapping another loopback URL or nothing", () => {
    expect(
      isCastableUrl(proxy("http://127.0.0.1:8765/torrent/stream/a/0")).ok,
    ).toBe(false);
    expect(isCastableUrl("http://127.0.0.1:8765/proxy").ok).toBe(false);
  });

  it("rejects streams whose headers need Referer / Origin / Authorization / Cookie", () => {
    const url = "https://cdn.example.com/a.mp4";
    expect(isCastableUrl(url, { Referer: "https://site/" })).toEqual({
      ok: false,
      reason: CAST_REASON.headers,
    });
    expect(isCastableUrl(url, { cookie: "a=b" }).ok).toBe(false);
    expect(isCastableUrl(url, { Authorization: "Bearer x" }).ok).toBe(false);
  });

  it("allows User-Agent-only and blank headers", () => {
    const url = "https://cdn.example.com/a.mp4";
    expect(
      isCastableUrl(url, { "User-Agent": "Mozilla", Referer: "  " }),
    ).toEqual({ ok: true, url });
  });

  it("does not unwrap a non-loopback (remote) proxy", () => {
    const url = "https://proxy.example.net/proxy?url=x&referer=y";
    expect(isCastableUrl(url)).toEqual({ ok: true, url });
  });
});

describe("castContentType", () => {
  it("maps HLS, DASH, WebM and MP4", () => {
    expect(castContentType("https://a/b.m3u8")).toBe("application/x-mpegURL");
    expect(castContentType("https://a/b", true)).toBe("application/x-mpegURL");
    expect(castContentType("https://a/b", false, "hls")).toBe(
      "application/x-mpegURL",
    );
    expect(castContentType("https://a/b.mpd")).toBe("application/dash+xml");
    expect(castContentType("https://a/b.webm")).toBe("video/webm");
    expect(castContentType("https://a/b.mp4")).toBe("video/mp4");
    expect(castContentType("https://a/b")).toBe("video/mp4");
  });
});

describe("castSubtitleTracks", () => {
  it("keeps reachable VTT tracks with stable ids and source indices", () => {
    const tracks = castSubtitleTracks([
      { url: "https://s/en.vtt", label: "English", srclang: "en" },
      {
        url: "https://s/fr.srt",
        label: "French",
        srclang: "fr",
        format: "srt",
      },
      { url: "https://s/es", label: "Spanish", srclang: "es", format: "vtt" },
      {
        url: "https://s/de.vtt",
        label: "German",
        srclang: "de",
        headers: { Referer: "https://x" },
      },
      { url: "http://127.0.0.1:1/x.vtt", label: "Local", srclang: "ja" },
      { url: "https://s/ass.ass", label: "ASS", srclang: "en", format: "ass" },
    ]);
    expect(
      tracks.map((t) => [t.sourceIndex, t.track.id, t.track.name]),
    ).toEqual([
      [0, 1, "English"],
      [2, 2, "Spanish"],
    ]);
    expect(tracks[0].track).toMatchObject({
      type: "text",
      subtype: "subtitles",
      contentId: "https://s/en.vtt",
      contentType: "text/vtt",
      language: "en",
    });
  });

  it("handles missing input", () => {
    expect(castSubtitleTracks(undefined)).toEqual([]);
  });
});

describe("castTrackIdForSubtitle", () => {
  const subs = [
    { url: "https://s/fr.srt", label: "French", srclang: "fr" },
    { url: "https://s/en.vtt", label: "English", srclang: "en" },
  ];
  it("maps the active external subtitle to its cast track id", () => {
    expect(castTrackIdForSubtitle("ext:1", subs)).toBe(1);
  });
  it("returns null for off, embedded or non-castable tracks", () => {
    expect(castTrackIdForSubtitle("off", subs)).toBeNull();
    expect(castTrackIdForSubtitle("emb:0", subs)).toBeNull();
    expect(castTrackIdForSubtitle("ext:0", subs)).toBeNull();
  });
});

describe("buildCastMediaInfo", () => {
  it("builds tvShow metadata, poster, duration and subtitle tracks", () => {
    const info = buildCastMediaInfo({
      url: "https://cdn/ep3.m3u8",
      isM3U8: true,
      animeTitle: " Frieren ",
      episodeTitle: "The Hero",
      episodeNumber: 3,
      posterUri: "https://img/p.jpg",
      subtitles: [{ url: "https://s/en.vtt", label: "English", srclang: "en" }],
      durationSeconds: 1420,
    });
    expect(info).toEqual({
      contentUrl: "https://cdn/ep3.m3u8",
      contentId: "https://cdn/ep3.m3u8",
      contentType: "application/x-mpegURL",
      streamType: "buffered",
      metadata: {
        type: "tvShow",
        title: "The Hero",
        seriesTitle: "Frieren",
        episodeNumber: 3,
        images: [{ url: "https://img/p.jpg" }],
      },
      mediaTracks: [
        expect.objectContaining({
          id: 1,
          contentId: "https://s/en.vtt",
          contentType: "text/vtt",
        }),
      ],
      streamDuration: 1420,
    });
  });

  it('falls back to "Episode N" and drops unreachable posters / empty extras', () => {
    const info = buildCastMediaInfo({
      url: "https://cdn/ep.mp4",
      episodeNumber: 7,
      posterUri: "file:///poster.jpg",
      durationSeconds: 0,
    });
    expect(info.contentType).toBe("video/mp4");
    expect(info.metadata).toEqual({
      type: "tvShow",
      title: "Episode 7",
      episodeNumber: 7,
    });
    expect(info.mediaTracks).toBeUndefined();
    expect(info.streamDuration).toBeUndefined();
  });

  it("uses the series title when nothing else is known", () => {
    expect(
      buildCastMediaInfo({ url: "https://a/b.mp4", animeTitle: "Mushishi" })
        .metadata,
    ).toEqual({
      type: "tvShow",
      title: "Mushishi",
      seriesTitle: "Mushishi",
    });
  });
});
