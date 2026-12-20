/**
 * Metadata repository: provider adapters map into one model, and AniList outages fall back to
 * Jikan, then Kitsu (keyed by MAL id) so Search / Details still render.
 */

const mockGraphql = jest.fn();
const mockLoadAnimeDetails = jest.fn();
const mockFetch = jest.fn();
const mockLocal = jest.fn();
const mockResolveAnilistId = jest.fn();

jest.mock("@/cache/anilistGraphql", () => ({
  anilistGraphql: (...args: unknown[]) => mockGraphql(...args),
}));
jest.mock("@/entities/animeDetails", () => ({
  loadAnimeDetails: (...args: unknown[]) => mockLoadAnimeDetails(...args),
}));
jest.mock("@/cache/fetchWithSourceHealth", () => ({
  fetchWithSourceHealth: (...args: unknown[]) => mockFetch(...args),
}));
jest.mock("@/utils/localDb", () => ({
  getLocalAnime: (id: number) => mockLocal(id),
}));
jest.mock("../anilistIdResolver", () => ({
  resolveAnilistIdFromMal: (id: number) => mockResolveAnilistId(id),
}));
jest.mock("@/cache/animeMediaCache", () => ({
  setAnimeMediaMany: jest.fn(async () => {}),
}));
jest.mock("@/cache", () => ({ getAnimeMedia: jest.fn(async () => null) }));
jest.mock("@/cache/query", () => ({
  cachedQuery: async (
    _ns: string,
    _key: string,
    fetcher: () => Promise<unknown>,
  ) => fetcher(),
}));

import { SourceUnavailableError } from "@/cache/net/netErrors";
import {
  fromAnilistDetails,
  fromAnilistMedia,
  mapAnilistHomeFeed,
} from "../anilistAdapter";
import {
  JIKAN_GENRE_IDS,
  fromJikanAnime,
  jikanHomeFeed,
  jikanSearch,
  jikanSearchPath,
  matchesFilters,
  planJikanSearch,
} from "../jikanAdapter";
import { mapKitsuSearch } from "../kitsuAdapter";
import {
  ANILIST_ID_WAIT_MS,
  detailsFromLegacy,
  loadDetails,
  searchAnime,
  shouldFallback,
  toLegacyMedia,
} from "../repository";

const anilistDown = () => new SourceUnavailableError("anilist", "ESOURCEOPEN");
const jikanBody = (data: unknown) => ({ data: { data } });
const FRIEREN_JIKAN = {
  mal_id: 52991,
  title: "Sousou no Frieren",
  title_english: "Frieren: Beyond Journey's End",
  title_japanese: "葬送のフリーレン",
  images: { jpg: { large_image_url: "https://cdn.myanimelist.net/f.jpg" } },
  synopsis: "An elf mage...",
  score: 9.31,
  members: 1000000,
  episodes: 28,
  type: "TV",
  status: "Finished Airing",
  year: 2023,
  genres: [{ name: "Adventure" }],
  aired: {
    prop: {
      from: { day: 29, month: 9, year: 2023 },
      to: { day: 22, month: 3, year: 2024 },
    },
  },
};

beforeEach(() => {
  mockGraphql.mockReset();
  mockLoadAnimeDetails.mockReset();
  mockFetch.mockReset();
  mockLocal.mockReset().mockResolvedValue(null);
  mockResolveAnilistId.mockReset().mockResolvedValue(null);
});

describe("adapters", () => {
  it("maps AniList media and drops records without a MAL id", () => {
    const m = fromAnilistMedia({
      id: 154587,
      idMal: 52991,
      title: { english: "Frieren", romaji: "Sousou no Frieren" },
      coverImage: { large: "c.jpg" },
      averageScore: 90,
      startDate: { year: 2023 },
      nextAiringEpisode: { episode: 5, airingAt: 1 },
    });
    expect(m).toMatchObject({
      malId: 52991,
      anilistId: 154587,
      score: 90,
      seasonYear: 2023,
      nextAiring: { episode: 5, airingAt: 1 },
      provider: "anilist",
    });
    expect(fromAnilistMedia({ id: 1 })).toBeNull();
    const feed = mapAnilistHomeFeed({
      trending: [{ idMal: 1 }, { id: 2 }],
      season: [],
      nextSeason: [],
      popular: [],
      top: [],
    });
    expect(feed.trending.map((x) => x.malId)).toEqual([1]);
  });

  it("flags AniList records without tab totals as partial", () => {
    expect(fromAnilistDetails({ idMal: 1 })?.partial).toBe(true);
    const full = fromAnilistDetails({
      idMal: 1,
      reviews: { pageInfo: { total: 3 } },
      recommendations: { pageInfo: { total: 0 } },
    });
    expect(full).toMatchObject({
      partial: false,
      reviewCount: 3,
      recommendationCount: 0,
    });
  });

  it("normalizes Jikan scores, formats and statuses to the AniList vocabulary", () => {
    expect(fromJikanAnime(FRIEREN_JIKAN)).toMatchObject({
      malId: 52991,
      anilistId: null,
      score: 93,
      format: "TV",
      status: "FINISHED",
      coverImage: "https://cdn.myanimelist.net/f.jpg",
      title: {
        romaji: "Sousou no Frieren",
        english: "Frieren: Beyond Journey's End",
      },
      provider: "jikan",
    });
    expect(
      fromJikanAnime({
        ...FRIEREN_JIKAN,
        type: "Movie",
        status: "Currently Airing",
      }),
    ).toMatchObject({
      format: "MOVIE",
      status: "RELEASING",
    });
  });

  it("builds Jikan search URLs from the shared filters", () => {
    const path = jikanSearchPath("frieren", {
      format: "TV",
      status: "RELEASING",
      year: 2023,
    });
    expect(path).toContain("q=frieren");
    expect(path).toContain("type=tv");
    expect(path).toContain("status=airing");
    expect(path).toContain("start_date=2023-01-01");
    expect(path).toContain("sfw=true");
    expect(jikanSearchPath("", {})).toContain("order_by=members");
  });

  it("maps season and genre filters onto Jikan params", () => {
    const path = jikanSearchPath("mecha show", {
      year: 2023,
      season: "FALL",
      genre: "Mecha",
      format: "MUSIC",
    });
    const p = new URLSearchParams(path.split("?")[1]);
    expect(path.startsWith("/anime?")).toBe(true);
    expect(p.get("genres")).toBe(String(JIKAN_GENRE_IDS.Mecha));
    expect(p.get("start_date")).toBe("2023-10-01");
    // end_date bounds the end of airing on Jikan: never sent (would drop airing shows).
    expect(p.has("end_date")).toBe(false);
    expect(p.get("type")).toBe("music");
    expect(
      planJikanSearch("mecha show", { year: 2023, season: "FALL" })
        .clientFilters,
    ).toEqual({ year: 2023, season: "FALL" });
    expect(JIKAN_GENRE_IDS.Thriller).toBe(41);
  });

  it("browses by year through the season lists, filtering genre / status on the results", () => {
    expect(
      jikanSearchPath("", { year: 2024, season: "SPRING", format: "TV" }),
    ).toBe("/seasons/2024/spring?sfw=true&limit=25&filter=tv");
    const plan = planJikanSearch("", {
      year: 2012,
      season: "SPRING",
      genre: "Action",
      status: "FINISHED",
    });
    expect(plan.paths).toEqual(["/seasons/2012/spring?sfw=true&limit=25"]);
    expect(plan.clientFilters).toEqual({ genre: "Action", status: "FINISHED" });
    // A year alone: all four season lists.
    expect(planJikanSearch("", { year: 2012 }).paths).toEqual([
      "/seasons/2012/winter?sfw=true&limit=25",
      "/seasons/2012/spring?sfw=true&limit=25",
      "/seasons/2012/summer?sfw=true&limit=25",
      "/seasons/2012/fall?sfw=true&limit=25",
    ]);
    // A query needs /anime.
    expect(jikanSearchPath("x", { year: 2024, season: "SPRING" })).toMatch(
      /^\/anime\?/,
    );
  });

  it("keeps filters Jikan can't express for the client side", () => {
    expect(planJikanSearch("", { season: "WINTER" }).clientFilters).toEqual({
      season: "WINTER",
    });
    expect(
      planJikanSearch("", { status: "HIATUS", genre: "Isekai" }).clientFilters,
    ).toEqual({ status: "HIATUS", genre: "Isekai" });
  });

  it("normalizes Jikan season and theme genres for client-side filtering", () => {
    const m = fromJikanAnime({
      mal_id: 1,
      season: null,
      aired: { prop: { from: { year: 2024, month: 11, day: 2 } } },
      genres: [{ name: "Action" }, { name: "Suspense" }],
      themes: [{ name: "Mecha" }, { name: "School" }],
    })!;
    expect(m.season).toBe("FALL");
    expect(m.genres).toEqual(["Action", "Thriller", "Mecha"]);
    expect(
      matchesFilters(m, { season: "FALL", year: 2024, genre: "Mecha" }),
    ).toBe(true);
    expect(matchesFilters(m, { season: "SPRING" })).toBe(false);
    expect(matchesFilters(m, { genre: "Romance" })).toBe(false);
    expect(matchesFilters(m, { status: "HIATUS" })).toBe(false);
  });

  it("maps Kitsu search hits to MAL ids through included mappings", () => {
    const out = mapKitsuSearch({
      data: [
        {
          id: "1",
          attributes: {
            canonicalTitle: "Frieren",
            titles: { en: "Frieren" },
            averageRating: "88.7",
            subtype: "TV",
          },
          relationships: {
            mappings: { data: [{ id: "m1", type: "mappings" }] },
          },
        },
        {
          id: "2",
          attributes: { canonicalTitle: "No MAL" },
          relationships: { mappings: { data: [] } },
        },
      ],
      included: [
        {
          id: "m1",
          type: "mappings",
          attributes: {
            externalSite: "myanimelist/anime",
            externalId: "52991",
          },
        },
      ],
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      malId: 52991,
      score: 89,
      format: "TV",
      provider: "kitsu",
    });
  });

  it("round-trips a fallback record through the legacy context shape", () => {
    const d = {
      ...(fromJikanAnime(FRIEREN_JIKAN) as NonNullable<
        ReturnType<typeof fromJikanAnime>
      >),
      startDate: { year: 2023, month: 9, day: 29 },
      endDate: null,
      partial: true,
      reviewCount: null,
      recommendationCount: null,
    };
    const legacy = toLegacyMedia(d);
    expect(legacy).toMatchObject({
      idMal: 52991,
      averageScore: 93,
      coverImage: { large: d.coverImage },
    });
    const back = detailsFromLegacy(legacy);
    expect(back).toMatchObject({
      malId: 52991,
      provider: "jikan",
      partial: true,
      startDate: d.startDate,
    });
  });
});

describe("searchAnime", () => {
  it("uses AniList when it answers", async () => {
    mockGraphql.mockResolvedValue({
      data: { Page: { media: [{ id: 1, idMal: 10, title: { romaji: "A" } }] } },
    });
    const r = await searchAnime("a", {});
    expect(r.provider).toBe("anilist");
    expect(r.data.map((m) => m.malId)).toEqual([10]);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("falls back to Jikan when the AniList circuit is open", async () => {
    mockGraphql.mockRejectedValue(anilistDown());
    mockFetch.mockResolvedValue(jikanBody([FRIEREN_JIKAN]));
    const r = await searchAnime("frieren", {});
    expect(r.provider).toBe("jikan");
    expect(r.data[0].malId).toBe(52991);
    expect(mockFetch.mock.calls[0][0]).toContain("api.jikan.moe/v4/anime?");
    expect(mockFetch.mock.calls[0][1]).toMatchObject({ source: "jikan" });
  });

  it("falls back to Kitsu when Jikan fails too, and rethrows the AniList error if all fail", async () => {
    mockGraphql.mockRejectedValue(anilistDown());
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes("jikan")) throw new Error("jikan down");
      return {
        data: {
          data: [
            {
              id: "1",
              attributes: { canonicalTitle: "F" },
              relationships: { mappings: { data: [{ id: "m" }] } },
            },
          ],
          included: [
            {
              id: "m",
              type: "mappings",
              attributes: {
                externalSite: "myanimelist/anime",
                externalId: "5",
              },
            },
          ],
        },
      };
    });
    expect((await searchAnime("f", {})).provider).toBe("kitsu");

    mockFetch.mockRejectedValue(new Error("all down"));
    const err = await searchAnime("f", {}).catch((e) => e);
    expect(err).toBeInstanceOf(SourceUnavailableError);
  });

  it("never falls back for a cancelled request", async () => {
    expect(
      shouldFallback(Object.assign(new Error("x"), { code: "ERR_CANCELED" })),
    ).toBe(false);
    mockGraphql.mockRejectedValue(
      Object.assign(new Error("canceled"), { code: "ERR_CANCELED" }),
    );
    await expect(searchAnime("a", {})).rejects.toThrow("canceled");
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe("loadDetails", () => {
  const ANILIST_FULL = {
    id: 154587,
    idMal: 52991,
    title: { romaji: "Sousou no Frieren" },
    reviews: { pageInfo: { total: 2 } },
    recommendations: { pageInfo: { total: 5 } },
  };

  it("returns the AniList record with its legacy shape", async () => {
    mockLoadAnimeDetails.mockResolvedValue(ANILIST_FULL);
    const r = await loadDetails(52991);
    expect(r?.provider).toBe("anilist");
    expect(r?.data).toMatchObject({
      malId: 52991,
      partial: false,
      reviewCount: 2,
    });
    expect(r?.legacy).toBe(ANILIST_FULL);
  });

  it("falls back to a partial Jikan record (with the mapped AniList id) when AniList is down", async () => {
    mockLoadAnimeDetails.mockRejectedValue(
      Object.assign(new Error("timeout"), { code: "ECONNABORTED" }),
    );
    mockFetch.mockResolvedValue(jikanBody(FRIEREN_JIKAN));
    mockResolveAnilistId.mockResolvedValue(154587);
    const r = await loadDetails(52991);
    expect(r?.provider).toBe("jikan");
    expect(r?.data).toMatchObject({
      malId: 52991,
      anilistId: 154587,
      partial: true,
      score: 93,
    });
    expect(r?.legacy).toMatchObject({
      id: 154587,
      idMal: 52991,
      metadataProvider: "jikan",
    });
    expect(mockFetch.mock.calls[0][0]).toBe(
      "https://api.jikan.moe/v4/anime/52991",
    );
  });

  it("doesn't hold the fallback for a slow AniList id lookup", async () => {
    jest.useFakeTimers();
    try {
      mockLoadAnimeDetails.mockRejectedValue(anilistDown());
      mockFetch.mockResolvedValue(jikanBody(FRIEREN_JIKAN));
      mockResolveAnilistId.mockReturnValue(new Promise(() => {}));
      const pending = loadDetails(52991);
      await jest.advanceTimersByTimeAsync(ANILIST_ID_WAIT_MS);
      const r = await pending;
      expect(r?.provider).toBe("jikan");
      expect(r?.data.anilistId).toBeNull();
      expect(r?.legacy.id).toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });

  it("uses Kitsu (MAL mapping) when Jikan has nothing", async () => {
    mockLoadAnimeDetails.mockRejectedValue(anilistDown());
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes("jikan")) return jikanBody(null);
      return {
        data: {
          included: [
            {
              type: "anime",
              id: "9",
              attributes: { canonicalTitle: "Frieren" },
            },
          ],
        },
      };
    });
    const r = await loadDetails(52991);
    expect(r?.provider).toBe("kitsu");
    expect(mockFetch.mock.calls[1][0]).toContain(
      "filter[externalSite]=myanimelist/anime",
    );
  });

  it("keeps an on-screen AniList partial instead of falling back", async () => {
    mockLoadAnimeDetails.mockImplementation(
      async (_id: number, opts: { onPartial?: (m: unknown) => void }) => {
        opts.onPartial?.({ idMal: 52991, title: { romaji: "F" } });
        throw anilistDown();
      },
    );
    const onPartial = jest.fn();
    await expect(loadDetails(52991, { onPartial })).rejects.toBeInstanceOf(
      SourceUnavailableError,
    );
    expect(onPartial).toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rethrows the AniList error when no provider has the show", async () => {
    const err = Object.assign(new Error("rate limited"), {
      response: { status: 429 },
    });
    mockLoadAnimeDetails.mockRejectedValue(err);
    mockFetch.mockRejectedValue(new Error("down"));
    await expect(loadDetails(1)).rejects.toBe(err);
  });
});

describe("jikanSearch", () => {
  it("drops results that miss a client-side filter", async () => {
    mockFetch.mockResolvedValue(
      jikanBody([
        { ...FRIEREN_JIKAN, mal_id: 1, season: "fall", year: 2023 },
        { ...FRIEREN_JIKAN, mal_id: 2, season: "winter", year: 2023 },
      ]),
    );
    const out = await jikanSearch("frieren", { year: 2023, season: "FALL" });
    expect(out.map((m) => m.malId)).toEqual([1]);
    expect(mockFetch.mock.calls[0][0]).toContain("start_date=2023-10-01");
  });
});

describe("jikanSearch (season lists)", () => {
  it("merges a year's season lists by popularity, deduplicated and filtered", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes("/winter"))
        return jikanBody([
          {
            ...FRIEREN_JIKAN,
            mal_id: 1,
            members: 10,
            genres: [{ name: "Action" }],
          },
          {
            ...FRIEREN_JIKAN,
            mal_id: 2,
            members: 99,
            genres: [{ name: "Drama" }],
          },
        ]);
      if (url.includes("/fall")) throw new Error("x");
      return jikanBody([
        {
          ...FRIEREN_JIKAN,
          mal_id: 3,
          members: 50,
          genres: [{ name: "Action" }],
        },
        {
          ...FRIEREN_JIKAN,
          mal_id: 1,
          members: 10,
          genres: [{ name: "Action" }],
        },
      ]);
    });
    const out = await jikanSearch("", { year: 2012, genre: "Action" });
    expect(out.map((m) => m.malId)).toEqual([3, 1]);
    expect(mockFetch).toHaveBeenCalledTimes(4);
  });
});

describe("jikanHomeFeed", () => {
  it("serves the lists that answered and fails only when all fail", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes("/seasons/upcoming")) throw new Error("x");
      return jikanBody([FRIEREN_JIKAN]);
    });
    const feed = await jikanHomeFeed();
    expect(feed.trending).toHaveLength(1);
    expect(feed.nextSeason).toEqual([]);
    mockFetch.mockRejectedValue(new Error("down"));
    await expect(jikanHomeFeed()).rejects.toThrow("down");
  });
});
