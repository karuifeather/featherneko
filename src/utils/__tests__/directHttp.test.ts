/**
 * Direct (playback-source / ani.zip) requests run through the shared source runner: per-host
 * circuit breaker and budget, 5xx counted, 4xx returned untouched, local URLs bypassed.
 */

import axios from "axios";
import {
  directFetchJson,
  directRequestFull,
  directSourceForUrl,
} from "@/utils/direct/http";
import {
  getCircuitState,
  resetSourceHealth,
} from "@/cache/source/sourceHealth";
import {
  getBudgetSnapshot,
  resetSourceBudgets,
} from "@/cache/source/sourceBudget";
import { getSourceNetConfig } from "@/cache/source/sourceConfig";
import { isSourceUnavailableError } from "@/cache/net/netErrors";
import { isTransportFailure } from "@/utils/direct/race";

jest.mock("axios", () => ({
  __esModule: true,
  default: { request: jest.fn(), create: jest.fn() },
}));
jest.mock("@/cache/metrics", () => ({ recordCacheMetric: jest.fn() }));
jest.mock("@/utils/localServer", () => ({
  ensureLocalServerStarted: jest.fn(async () => {}),
  isLocalServerAvailable: () => false,
}));
jest.mock("@/utils/streamingEnv", () => ({
  getDirectFetchProxyUrl: () => null,
}));
jest.mock("@/downloads/storage", () => ({
  readLocalText: jest.fn(async () => "local"),
}));

const request = axios.request as jest.Mock;
const res = (status: number, data = "") => ({ status, data, headers: {} });

beforeEach(() => {
  request.mockReset();
  resetSourceHealth();
  resetSourceBudgets();
});

describe("directSourceForUrl", () => {
  it("maps provider hosts, ani.zip and local URLs", () => {
    expect(directSourceForUrl("https://www.anizone.to/anime/x")).toBe(
      "provider:anizone.to",
    );
    expect(
      directSourceForUrl("https://api.ani.zip/mappings?anilist_id=1"),
    ).toBe("anizip");
    expect(directSourceForUrl("http://127.0.0.1:8080/stream")).toBeNull();
    expect(directSourceForUrl("file:///data/sub.vtt")).toBeNull();
  });

  it("gives provider hosts a breaker and room for the hedged race", () => {
    const cfg = getSourceNetConfig("provider:anizone.to");
    expect(cfg.circuitBreaker).toBe(true);
    expect(cfg.maxConcurrent).toBeGreaterThanOrEqual(8);
    expect(getSourceNetConfig("anizip").circuitBreaker).not.toBe(false);
  });
});

describe("directRequestFull through the runner", () => {
  it("opens the circuit for a host after repeated 5xx, without touching other hosts", async () => {
    request.mockResolvedValue(res(503, "down"));
    const a = await directRequestFull("https://dead.example/a");
    expect(a.status).toBe(503); // callers still see the status
    await directRequestFull("https://dead.example/b");
    expect(getCircuitState("provider:dead.example")).toBe("open");

    request.mockClear();
    const err = await directRequestFull("https://dead.example/c").catch(
      (e) => e,
    );
    expect(isSourceUnavailableError(err)).toBe(true);
    expect(isTransportFailure(err)).toBe(true);
    expect(request).not.toHaveBeenCalled();

    request.mockResolvedValue(res(200, "ok"));
    expect((await directRequestFull("https://alive.example/a")).text).toBe(
      "ok",
    );
  });

  it("returns 4xx (incl. 429) untouched and never trips the breaker or pauses the host", async () => {
    request.mockResolvedValue(res(429));
    for (let i = 0; i < 3; i++)
      expect((await directRequestFull("https://busy.example/x")).status).toBe(
        429,
      );
    request.mockResolvedValue(res(404));
    expect((await directRequestFull("https://busy.example/y")).status).toBe(
      404,
    );
    expect(getCircuitState("provider:busy.example")).toBe("closed");
    expect(
      getBudgetSnapshot("provider:busy.example").pausedUntil,
    ).toBeLessThanOrEqual(Date.now());
  });

  it("counts connection errors toward the breaker", async () => {
    request.mockRejectedValue(
      Object.assign(new Error("Network Error"), { code: "ERR_NETWORK" }),
    );
    await expect(
      directRequestFull("https://flaky.example/1"),
    ).rejects.toBeTruthy();
    await expect(
      directRequestFull("https://flaky.example/2"),
    ).rejects.toBeTruthy();
    expect(getCircuitState("provider:flaky.example")).toBe("open");
  });

  it("bypasses the runner for source: null", async () => {
    request.mockResolvedValue(res(503));
    await directRequestFull("https://cdn.example/a.vtt", { source: null });
    await directRequestFull("https://cdn.example/b.vtt", { source: null });
    expect(getCircuitState("provider:cdn.example")).toBe("closed");
  });

  it("dispatches a burst of parallel requests to one host without queueing", async () => {
    const resolvers: Array<() => void> = [];
    request.mockImplementation(
      () =>
        new Promise((resolve) => resolvers.push(() => resolve(res(200, "{}")))),
    );
    const all = Array.from({ length: 8 }, (_, i) =>
      directFetchJson(`https://busy.example/${i}`),
    );
    for (let i = 0; i < 20 && request.mock.calls.length < 8; i++)
      await Promise.resolve();
    await new Promise((r) => setImmediate(r));
    expect(request).toHaveBeenCalledTimes(8);
    resolvers.forEach((r) => r());
    await Promise.all(all);
  });

  it("routes ani.zip through its own source", async () => {
    request.mockResolvedValue(res(502));
    await expect(
      directFetchJson("https://api.ani.zip/mappings?anilist_id=1"),
    ).rejects.toThrow("HTTP 502");
    await expect(
      directFetchJson("https://api.ani.zip/mappings?anilist_id=2"),
    ).rejects.toThrow("HTTP 502");
    expect(getCircuitState("anizip")).toBe("open");
  });
});
