/**
 * MAL -> AniList id without AniList: offline caches first, then ani.zip, then Kitsu mappings.
 * Hits persist through a simulated restart; misses are only remembered briefly in memory.
 */

const mockDirectFetch = jest.fn();
const mockFetch = jest.fn();
const mockLocal = jest.fn();
const mockMergeLocal = jest.fn();
const mockKitsuId = jest.fn();
const mockCachedAnilist = jest.fn();

jest.mock("react-native", () => ({ Platform: { OS: "android" } }));
jest.mock("@/utils/direct/http", () => ({
  directFetchJson: (...args: unknown[]) => mockDirectFetch(...args),
}));
jest.mock("@/cache/fetchWithSourceHealth", () => ({
  fetchWithSourceHealth: (...args: unknown[]) => mockFetch(...args),
}));
jest.mock("@/utils/localDb", () => ({
  getLocalAnime: (id: number) => mockLocal(id),
  mergeLocalAnime: (...args: unknown[]) => mockMergeLocal(...args),
}));
jest.mock("@/utils/kitsuResolver", () => ({
  resolveKitsuAnimeId: (...args: unknown[]) => mockKitsuId(...args),
}));
jest.mock("../anilistAdapter", () => ({
  readCachedAnilistDetails: (id: number) => mockCachedAnilist(id),
}));

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as cacheService from "@/cache/cacheService";
import { flushIndex } from "@/cache/persistent/cacheIndex";
import { getMapping } from "@/entities/mappingEntityStore";
import {
  getShowMatch,
  resetShowMatchStateForTests,
} from "@/utils/direct/showMatchCache";
import {
  MISS_TTL_MS,
  getKnownAnilistId,
  resetAnilistIdResolverForTests,
  resolveAnilistIdFromMal,
  resolvePlaybackAnilistId,
} from "../anilistIdResolver";

const T0 = 1_800_000_000_000;
let nowMs = T0;

async function restart() {
  await flushIndex();
  cacheService.resetCacheStateForTests();
  resetShowMatchStateForTests();
  resetAnilistIdResolverForTests();
}

const anizip = (mal: number, anilist: number | null) => ({
  titles: { en: "Frieren" },
  mappings: { mal_id: mal, anilist_id: anilist },
});

beforeEach(async () => {
  nowMs = T0;
  jest.spyOn(Date, "now").mockImplementation(() => nowMs);
  await AsyncStorage.clear();
  await restart();
  mockDirectFetch.mockReset();
  mockFetch.mockReset();
  mockLocal.mockReset().mockResolvedValue(null);
  mockMergeLocal.mockReset().mockResolvedValue(undefined);
  mockKitsuId.mockReset().mockResolvedValue(null);
  mockCachedAnilist.mockReset().mockResolvedValue(null);
});

afterEach(() => jest.restoreAllMocks());

it("maps through ani.zip by MAL id and persists both directions across a restart", async () => {
  mockDirectFetch.mockResolvedValue(anizip(52991, 154587));
  expect(await resolveAnilistIdFromMal(52991)).toBe(154587);
  expect(mockDirectFetch.mock.calls[0][0]).toBe(
    "https://api.ani.zip/mappings?mal_id=52991",
  );
  expect(mockMergeLocal).toHaveBeenCalledWith(52991, { anilistId: 154587 });

  await restart();
  mockDirectFetch.mockReset();
  expect(await resolveAnilistIdFromMal(52991)).toBe(154587);
  expect(mockDirectFetch).not.toHaveBeenCalled();
  expect(await getMapping("anilist", 154587)).toMatchObject({ malId: 52991 });
  // The ani.zip payload seeds the by-AniList-id cache the direct providers read.
  expect(await getShowMatch("np-anizip:154587")).toMatchObject({
    titles: { en: "Frieren" },
  });
});

it("uses offline sources (local row, cached AniList record) before the network", async () => {
  mockLocal.mockImplementation(async (id: number) =>
    id === 1 ? { malId: 1, anilistId: 11 } : null,
  );
  expect(await resolveAnilistIdFromMal(1)).toBe(11);
  mockCachedAnilist.mockImplementation(async (id: number) =>
    id === 2 ? { details: { anilistId: 22 } } : null,
  );
  expect(await getKnownAnilistId(2)).toBe(22);
  expect(mockDirectFetch).not.toHaveBeenCalled();
  expect(mockFetch).not.toHaveBeenCalled();
});

it("falls back to Kitsu's anilist/anime mapping when ani.zip is down", async () => {
  mockDirectFetch.mockRejectedValue(new Error("anizip 503"));
  mockKitsuId.mockResolvedValue({ kitsuId: "46474", confidence: "high" });
  mockFetch.mockResolvedValue({
    data: {
      included: [
        {
          type: "mappings",
          attributes: { externalSite: "myanimelist/anime", externalId: "1" },
        },
        {
          type: "mappings",
          attributes: { externalSite: "anilist/anime", externalId: "154587" },
        },
      ],
    },
  });
  expect(await resolveAnilistIdFromMal(52991)).toBe(154587);
  expect(mockKitsuId).toHaveBeenCalledWith({ idMal: 52991 });
  expect(mockFetch.mock.calls[0][0]).toContain("/anime/46474?include=mappings");
});

it("ignores an ani.zip answer for a different MAL id", async () => {
  mockDirectFetch.mockResolvedValue(anizip(999, 5));
  expect(await resolveAnilistIdFromMal(52991)).toBeNull();
});

it("remembers a miss briefly in memory only, then asks again", async () => {
  mockDirectFetch.mockResolvedValue(anizip(7, null));
  expect(await resolveAnilistIdFromMal(7)).toBeNull();
  expect(await resolveAnilistIdFromMal(7)).toBeNull();
  expect(mockDirectFetch).toHaveBeenCalledTimes(1);

  nowMs += MISS_TTL_MS + 1;
  mockDirectFetch.mockResolvedValue(anizip(7, 70));
  expect(await resolveAnilistIdFromMal(7)).toBe(70);
  expect(await getMapping("mal", 7)).toMatchObject({ anilistId: 70 });
});

it("shares one lookup between concurrent callers and rejects bad ids", async () => {
  mockDirectFetch.mockResolvedValue(anizip(3, 30));
  const [a, b] = await Promise.all([
    resolveAnilistIdFromMal(3),
    resolveAnilistIdFromMal(3),
  ]);
  expect([a, b]).toEqual([30, 30]);
  expect(mockDirectFetch).toHaveBeenCalledTimes(1);
  expect(await resolveAnilistIdFromMal(null)).toBeNull();
  expect(await resolveAnilistIdFromMal(0)).toBeNull();
});

it("resolvePlaybackAnilistId keeps a record's own id and maps MAL-only records", async () => {
  expect(await resolvePlaybackAnilistId({ id: 5, idMal: 52991 })).toBe(5);
  expect(mockDirectFetch).not.toHaveBeenCalled();
  mockDirectFetch.mockResolvedValue(anizip(52991, 154587));
  expect(await resolvePlaybackAnilistId({ id: undefined, idMal: 52991 })).toBe(
    154587,
  );
  mockDirectFetch.mockRejectedValue(new Error("down"));
  expect(await resolvePlaybackAnilistId({ idMal: 8 })).toBeNull();
  expect(await resolvePlaybackAnilistId(null)).toBeNull();
});
