/**
 * Direct streaming for records from the Jikan / Kitsu fallback (MAL id only): the AniList id is
 * mapped from the MAL id, and the MAL id is never mistaken for an AniList id.
 */

jest.mock("react-native", () => ({ Platform: { OS: "ios" } }));

const mockResolve = jest.fn();
const mockRace = jest.fn();
const mockBuildContext = jest.fn();

jest.mock("@/metadata/anilistIdResolver", () => ({
  resolveAnilistIdFromMal: (id: number) => mockResolve(id),
}));
jest.mock("@/utils/direct/race", () => ({
  raceDirectWatch: (...args: unknown[]) => mockRace(...args),
}));
jest.mock("@/utils/direct/match", () => ({
  buildDirectContext: async (media: unknown) => mockBuildContext(media),
}));

import {
  DirectStreamingAdapter,
  resolveDirectAnilistId,
} from "../adapters/directAdapter";

beforeEach(() => {
  mockResolve.mockReset();
  mockRace.mockReset().mockResolvedValue({
    provider: "kaa",
    defaultProvider: "kaa",
    streams: [
      {
        url: "https://cdn.test/a.m3u8",
        type: "hls",
        server: "S",
        audio: "sub",
      },
    ],
    subtitles: [],
    timings: {},
  });
  mockBuildContext
    .mockReset()
    .mockImplementation((media) => ({ media, anizip: null }));
});

describe("resolveDirectAnilistId", () => {
  it("uses a known AniList id as is", async () => {
    expect(
      await resolveDirectAnilistId("52991", {
        anilistId: 154587,
        malId: 52991,
      }),
    ).toBe(154587);
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it("maps the MAL id (never parses it as an AniList id) when the AniList id is missing or 0", async () => {
    mockResolve.mockResolvedValue(154587);
    expect(await resolveDirectAnilistId("52991", { malId: 52991 })).toBe(
      154587,
    );
    expect(
      await resolveDirectAnilistId("52991", { anilistId: 0, malId: 52991 }),
    ).toBe(154587);
    expect(mockResolve).toHaveBeenCalledWith(52991);
    mockResolve.mockResolvedValue(null);
    expect(await resolveDirectAnilistId("52991", { malId: 52991 })).toBeNull();
    mockResolve.mockRejectedValue(new Error("down"));
    expect(await resolveDirectAnilistId("52991", { malId: 52991 })).toBeNull();
  });

  it("reads animeId as the AniList id only without a MAL id", async () => {
    expect(await resolveDirectAnilistId("21", {})).toBe(21);
    expect(await resolveDirectAnilistId("x", {})).toBeNull();
  });
});

describe("DirectStreamingAdapter with a fallback record", () => {
  it("races providers with the AniList id mapped from the MAL id", async () => {
    mockResolve.mockResolvedValue(154587);
    const res = await new DirectStreamingAdapter().fetchStream("52991", 3, {
      malId: 52991,
      titleRomaji: "Sousou no Frieren",
    });
    expect(res.providerId).toBe("kaa");
    expect(mockBuildContext).toHaveBeenCalledWith(
      expect.objectContaining({ id: 154587, idMal: 52991 }),
    );
    expect(mockRace).toHaveBeenCalledWith(
      expect.objectContaining({ episode: 3 }),
    );
  });

  it("fails clearly instead of streaming the MAL id as an AniList id", async () => {
    mockResolve.mockResolvedValue(null);
    await expect(
      new DirectStreamingAdapter().fetchStream("52991", 1, { malId: 52991 }),
    ).rejects.toThrow("AniList ID is required");
    expect(mockRace).not.toHaveBeenCalled();
  });
});
