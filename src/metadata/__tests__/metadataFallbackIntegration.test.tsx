/**
 * AniList outage end to end through the real cache + network layers (only axios is mocked):
 * open AniList circuit -> Search and Home render Jikan data; Jikan down too -> Kitsu.
 */

import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import axios from "axios";
import { markFailure, resetSourceHealth } from "@/cache/source/sourceHealth";
import { resetSourceBudgets } from "@/cache/source/sourceBudget";
import { searchAnime } from "../repository";
import { useHomeFeed, type HomeFeedState } from "../hooks";

jest.mock("axios", () => ({
  __esModule: true,
  default: { request: jest.fn(), create: jest.fn() },
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const request = axios.request as jest.Mock;
const timeout = () =>
  Object.assign(new Error("timeout of 8000ms exceeded"), {
    code: "ECONNABORTED",
  });
const ok = (data: unknown) => ({ status: 200, data, headers: {} });
const JIKAN_ANIME = {
  mal_id: 52991,
  title: "Sousou no Frieren",
  score: 9.3,
  type: "TV",
  status: "Finished Airing",
};

function openCircuit(source: "anilist" | "jikan") {
  markFailure(source, timeout());
  markFailure(source, timeout());
}

const tick = async (n = 20) => {
  for (let i = 0; i < n; i++) {
    await act(async () => {
      await new Promise((r) => setImmediate(r));
    });
  }
};

beforeEach(() => {
  request.mockReset();
  resetSourceHealth();
  resetSourceBudgets();
});

it("search falls back to Jikan, then Kitsu, while AniList is down", async () => {
  openCircuit("anilist");
  request.mockImplementation(async (cfg: { url: string }) => {
    if (cfg.url.includes("graphql.anilist.co"))
      throw new Error("AniList must be short-circuited");
    if (cfg.url.includes("api.jikan.moe")) return ok({ data: [JIKAN_ANIME] });
    throw new Error(`unexpected ${cfg.url}`);
  });
  const viaJikan = await searchAnime("frieren-integration-1", {});
  expect(viaJikan.provider).toBe("jikan");
  expect(viaJikan.data[0].malId).toBe(52991);

  openCircuit("jikan");
  request.mockImplementation(async (cfg: { url: string }) => {
    if (cfg.url.includes("kitsu.io")) {
      return ok({
        data: [
          {
            id: "1",
            attributes: { canonicalTitle: "Frieren" },
            relationships: { mappings: { data: [{ id: "m" }] } },
          },
        ],
        included: [
          {
            id: "m",
            type: "mappings",
            attributes: {
              externalSite: "myanimelist/anime",
              externalId: "52991",
            },
          },
        ],
      });
    }
    throw new Error(`unexpected ${cfg.url}`);
  });
  const viaKitsu = await searchAnime("frieren-integration-2", {});
  expect(viaKitsu.provider).toBe("kitsu");
  expect(viaKitsu.data[0].malId).toBe(52991);
});

it("Home renders a Jikan feed when AniList is down and nothing is cached", async () => {
  openCircuit("anilist");
  request.mockImplementation(async (cfg: { url: string }) => {
    if (cfg.url.includes("api.jikan.moe")) return ok({ data: [JIKAN_ANIME] });
    throw new Error(`unexpected ${cfg.url}`);
  });
  const probe: { current: HomeFeedState | null } = { current: null };
  function Probe() {
    probe.current = useHomeFeed({ season: "WINTER", seasonYear: 1999 });
    return null;
  }
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(React.createElement(Probe));
  });
  // Jikan's budget is 3 requests/s: the 5 list requests take a little over a second.
  for (let i = 0; i < 40 && !probe.current?.feed; i++) {
    await act(async () => {
      await new Promise((res) => setTimeout(res, 100));
    });
  }
  await tick();
  expect(probe.current?.provider).toBe("jikan");
  expect(probe.current?.feed?.trending[0]?.malId).toBe(52991);
  expect(probe.current?.isLoading).toBe(false);
  expect(probe.current?.error).toBeNull();
  await act(async () => r.unmount());
});
