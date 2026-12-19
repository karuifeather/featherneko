jest.mock(
  "@env",
  () => ({
    REALDEBRID_PROXY_URL: "http://proxy.example.test:3333/realdebrid",
    STREAM_PROXY_URL: "http://proxy.example.test:3333/proxy",
    NYAA_PROXY_URL: "http://proxy.example.test:3333/nyaa",
    ANIMEAPI_URL: "https://animeapi.net",
    KUHI_API_URL: "",
  }),
  { virtual: true },
);

import type { AxiosInstance } from "axios";
import { NativeModules, Platform } from "react-native";

import { executeDebridRequest } from "@/utils/debrid/http";
import {
  ensureLocalServerStarted,
  getLocalServerDiagnostics,
  pingLocalServerHealth,
  resetLocalServerCacheForTest,
} from "@/utils/localServer";
import {
  getAllDebridApiBaseUrl,
  getNyaaProxyBaseUrl,
  getPremiumizeApiBaseUrl,
  getRealDebridApiBaseUrl,
  getStreamProxyEndpointUrl,
  getStreamProxyOrigin,
  getTorboxApiBaseUrl,
} from "@/utils/streamingEnv";

describe("debridHttpAndHealth", () => {
  const originalOs = Platform.OS;
  const originalLocalServer = NativeModules.LocalServer;
  const originalFetch = global.fetch;

  beforeEach(() => {
    resetLocalServerCacheForTest();
    Object.defineProperty(Platform, "OS", {
      value: "android",
      configurable: true,
    });
    delete NativeModules.LocalServer;
    global.fetch = jest.fn();
  });

  afterEach(() => {
    resetLocalServerCacheForTest();
    Object.defineProperty(Platform, "OS", {
      value: originalOs,
      configurable: true,
    });
    if (originalLocalServer === undefined) {
      delete NativeModules.LocalServer;
    } else {
      NativeModules.LocalServer = originalLocalServer;
    }
    global.fetch = originalFetch;
  });

  it("ignores dev .env Tailscale proxy URLs on Android even if LocalServer native module is absent", () => {
    expect(getRealDebridApiBaseUrl()).toBe(
      "https://api.real-debrid.com/rest/1.0",
    );
    expect(getAllDebridApiBaseUrl()).toBe("https://api.alldebrid.com");
    expect(getTorboxApiBaseUrl()).toBe("https://api.torbox.app/v1/api");
    expect(getPremiumizeApiBaseUrl()).toBe("https://www.premiumize.me/api");
    expect(getStreamProxyOrigin()).toBeNull();
    expect(getStreamProxyEndpointUrl()).toBe("");
    expect(getNyaaProxyBaseUrl()).toBeNull();
  });

  it("reports clear diagnostics when LocalServer native module is unavailable", async () => {
    const res = await pingLocalServerHealth();
    expect(res.ok).toBe(false);
    expect(res.error).toContain("LocalServer native module is unavailable");
    expect(getLocalServerDiagnostics()).toMatchObject({
      platform: "android",
      available: false,
      modulePresent: false,
    });
  });

  it("captures startup error details instead of failing silently", async () => {
    NativeModules.LocalServer = {
      startServer: jest
        .fn()
        .mockRejectedValue(new Error("Address already in use")),
      getServerInfo: jest.fn(),
    };

    const started = await ensureLocalServerStarted();
    expect(started).toBeNull();
    expect(getLocalServerDiagnostics().lastError).toBe(
      "Address already in use",
    );
  });

  it("pings GET /health over HTTP loopback and returns payload + latency", async () => {
    NativeModules.LocalServer = {
      startServer: jest.fn().mockResolvedValue({
        running: true,
        port: 11470,
        origin: "http://127.0.0.1:11470",
      }),
      getServerInfo: jest.fn(),
    };

    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          ok: true,
          port: 11470,
          origin: "http://127.0.0.1:11470",
          requestCount: 3,
          torrentReady: true,
        }),
    });

    const res = await pingLocalServerHealth();
    expect(global.fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:11470/health",
      expect.objectContaining({ method: "GET" }),
    );
    expect(res.ok).toBe(true);
    expect(res.port).toBe(11470);
    expect(res.origin).toBe("http://127.0.0.1:11470");
    expect(res.payload?.requestCount).toBe(3);
  });

  it("fails over to in-phone OkHttp proxy when RN XHR raises ERR_NETWORK", async () => {
    NativeModules.LocalServer = {
      startServer: jest.fn().mockResolvedValue({
        running: true,
        port: 11470,
        origin: "http://127.0.0.1:11470",
      }),
      getServerInfo: jest.fn(),
    };

    const networkErr = Object.assign(new Error("Network Error"), {
      isAxiosError: true,
      code: "ERR_NETWORK",
    });
    const fakeClient = {
      defaults: {
        baseURL: "https://api.real-debrid.com/rest/1.0",
        headers: { Authorization: "Bearer secret-token" },
      },
      get: jest.fn().mockRejectedValue(networkErr),
    } as unknown as AxiosInstance;

    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ username: "ash", type: "premium" }),
    });

    const data = await executeDebridRequest<{ username: string; type: string }>(
      fakeClient,
      "realdebrid",
      { method: "GET", url: "/user" },
    );

    expect(data).toEqual({ username: "ash", type: "premium" });
    expect(global.fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:11470/realdebrid/user",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({
          Authorization: "Bearer secret-token",
        }),
      }),
    );
  });

  it("routes TorBox fallback via /torbox/v1/api and surfaces upstream 502 cause", async () => {
    NativeModules.LocalServer = {
      startServer: jest.fn().mockResolvedValue({
        running: true,
        port: 11470,
        origin: "http://127.0.0.1:11470",
      }),
      getServerInfo: jest.fn(),
    };

    const networkErr = Object.assign(new Error("Network Error"), {
      isAxiosError: true,
      code: "ERR_NETWORK",
    });
    const fakeClient = {
      defaults: {
        baseURL: "https://api.torbox.app/v1/api",
        headers: { Authorization: "Bearer tb-key" },
      },
      get: jest.fn().mockRejectedValue(networkErr),
    } as unknown as AxiosInstance;

    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      status: 502,
      statusText: "Bad Gateway",
      text: async () =>
        JSON.stringify({
          error:
            "Proxy failed (https://api.torbox.app): UnknownHostException: api.torbox.app",
        }),
    });

    await expect(
      executeDebridRequest(fakeClient, "torbox", {
        method: "GET",
        url: "/user/me",
      }),
    ).rejects.toThrow(
      "Cannot reach api.torbox.app (Proxy failed (https://api.torbox.app): UnknownHostException: api.torbox.app)",
    );

    expect(global.fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:11470/torbox/v1/api/user/me",
      expect.anything(),
    );
  });
});
