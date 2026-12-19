/**
 * Tests for maybeProxyStreamUrl (Web HLS and Referer/Origin/UA-locked MP4 proxying vs Native/Debrid pass-through).
 */

jest.mock("react-native", () => ({ Platform: { OS: "web" } }));

import { Platform } from "react-native";
import { maybeProxyStreamUrl } from "../streamingEnv";

const DEV_PROXY_OPTS = {
  explicitProxyUrl: "",
  webProxyEndpointUrl: "http://localhost:3333/proxy",
};

describe("maybeProxyStreamUrl", () => {
  beforeEach(() => {
    (Platform as { OS: string }).OS = "web";
  });

  it("proxies Web MP4 streams that require Referer/Origin/User-Agent headers even when STREAM_PROXY_URL is unset", () => {
    const target = "https://cdn.example/episode-05.mp4?sig=abc%2Bdef";
    const result = maybeProxyStreamUrl(
      target,
      {
        Referer: "https://aniwaves.to/",
        Origin: "https://aniwaves.to",
        "User-Agent": "CustomUA/1.0",
      },
      false,
      DEV_PROXY_OPTS,
    );

    expect(result.clearHeaders).toBe(true);
    expect(result.url).toBe(
      `http://localhost:3333/proxy?url=${encodeURIComponent(target)}&referer=${encodeURIComponent(
        "https://aniwaves.to/",
      )}&origin=${encodeURIComponent("https://aniwaves.to")}&ua=${encodeURIComponent("CustomUA/1.0")}`,
    );
  });

  it("proxies Web HLS streams through local dev proxy", () => {
    const target = "https://cdn.example/master.m3u8";
    const result = maybeProxyStreamUrl(
      target,
      { Referer: "https://anineko.to/" },
      true,
      DEV_PROXY_OPTS,
    );

    expect(result.clearHeaders).toBe(true);
    expect(result.url).toBe(
      `http://localhost:3333/proxy?url=${encodeURIComponent(target)}&referer=${encodeURIComponent(
        "https://anineko.to/",
      )}`,
    );
  });

  it("leaves Web headerless Debrid MP4 streams direct when STREAM_PROXY_URL is unset", () => {
    const target = "https://download.real-debrid.com/d/FILE123/Episode.mp4";
    const result = maybeProxyStreamUrl(target, null, false, DEV_PROXY_OPTS);

    expect(result).toEqual({ url: target, clearHeaders: false });
  });

  it("does not double-wrap streams already pointed at the proxy", () => {
    const alreadyProxied =
      "http://localhost:3333/proxy?url=https%3A%2F%2Fcdn.example%2Fep.mp4";
    const result = maybeProxyStreamUrl(
      alreadyProxied,
      { Referer: "https://aniwaves.to/" },
      false,
      DEV_PROXY_OPTS,
    );

    expect(result).toEqual({ url: alreadyProxied, clearHeaders: true });
  });

  it("preserves native headers without wrapping when running on native with STREAM_PROXY_URL unset", () => {
    (Platform as { OS: string }).OS = "android";
    const target = "https://cdn.example/episode-05.mp4";
    const result = maybeProxyStreamUrl(
      target,
      { Referer: "https://aniwaves.to/" },
      false,
      DEV_PROXY_OPTS,
    );

    expect(result).toEqual({ url: target, clearHeaders: false });
  });

  it("proxies streams unconditionally when explicit proxy URL is set", () => {
    (Platform as { OS: string }).OS = "android";
    const target = "https://download.real-debrid.com/d/FILE123/Episode.mp4";
    const result = maybeProxyStreamUrl(target, null, false, {
      explicitProxyUrl: "http://proxy.example.test:3333/proxy/",
    });

    expect(result).toEqual({
      url: `http://proxy.example.test:3333/proxy?url=${encodeURIComponent(target)}`,
      clearHeaders: true,
    });
  });

  it("forwards Authorization query param when proxying header-locked streams on web", () => {
    const target = "https://cdn.example/manifest.mpd";
    const result = maybeProxyStreamUrl(
      target,
      {
        Authorization: "Bearer tok123",
        Referer: "https://www.animeonsen.xyz/",
      },
      false,
      { ...DEV_PROXY_OPTS, streamType: "dash" },
    );

    expect(result.clearHeaders).toBe(true);
    expect(result.url).toContain("auth=Bearer%20tok123");
    expect(result.url).toContain("referer=https%3A%2F%2Fwww.animeonsen.xyz%2F");
  });

  it("keeps native Android DASH manifests unproxied so ExoPlayer preserves headers & BaseURLs", () => {
    (Platform as { OS: string }).OS = "android";
    const target = "https://cdn.example/manifest.mpd";
    const result = maybeProxyStreamUrl(
      target,
      {
        Authorization: "Bearer tok123",
        Referer: "https://www.animeonsen.xyz/",
      },
      false,
      {
        explicitProxyUrl: "",
        webProxyEndpointUrl: "http://127.0.0.1:11470/proxy",
        streamType: "dash",
      },
    );

    expect(result).toEqual({ url: target, clearHeaders: false });
  });
});
