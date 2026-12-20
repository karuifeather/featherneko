const mockGql = jest.fn();
const mockGet = jest.fn();
const mockSet = jest.fn(async () => undefined);
jest.mock("@/cache/anilistGraphql", () => ({
  anilistGraphql: (...a: unknown[]) => mockGql(...a),
}));
jest.mock("@/entities/mappingEntityStore", () => ({
  getMapping: (...a: unknown[]) => mockGet(...a),
  setMapping: (...a: unknown[]) => mockSet(...(a as [])),
}));

import { fillMissingCovers, resolveMissingMalIds } from "../resolve";

beforeEach(() => {
  mockGql.mockReset();
  mockGet.mockReset();
  mockSet.mockClear();
});

describe("resolveMissingMalIds", () => {
  it("uses cached mappings, then one AniList query for the rest", async () => {
    mockGet.mockImplementation(async (_s: string, id: number) =>
      id === 1 ? { malId: 11, anilistId: 1 } : null,
    );
    mockGql.mockResolvedValue({
      data: {
        Page: {
          media: [
            {
              id: 2,
              idMal: 22,
              title: { english: "Two" },
              coverImage: { large: "two.jpg" },
            },
            { id: 3, idMal: null },
          ],
        },
      },
    });
    const out = await resolveMissingMalIds([
      { anilistId: 1, status: "watching", progress: 1 },
      { anilistId: 2, status: "plan", progress: 0 },
      { anilistId: 3, status: "plan", progress: 0 },
      { malId: 50, status: "plan", progress: 0 },
    ]);
    expect(out.map((e) => e.malId)).toEqual([11, 22, undefined, 50]);
    expect(out[1]).toMatchObject({
      title: "Two",
      titleEnglish: "Two",
      coverImage: "two.jpg",
    });
    expect(mockGql).toHaveBeenCalledTimes(1);
    expect(mockGql.mock.calls[0][1]).toEqual({ ids: [2, 3] });
    expect(mockSet).toHaveBeenCalledWith("mal", 22, {
      malId: 22,
      anilistId: 2,
    });
  });

  it("leaves entries unmatched when AniList fails", async () => {
    mockGet.mockResolvedValue(null);
    mockGql.mockRejectedValue(new Error("down"));
    const out = await resolveMissingMalIds([
      { anilistId: 2, status: "plan", progress: 0 },
    ]);
    expect(out[0].malId).toBeUndefined();
  });

  it("skips the network when nothing is missing", async () => {
    await resolveMissingMalIds([{ malId: 1, status: "plan", progress: 0 }]);
    expect(mockGql).not.toHaveBeenCalled();
  });
});

describe("fillMissingCovers", () => {
  it("fetches covers by MAL id for entries without one", async () => {
    mockGql.mockResolvedValue({
      data: {
        Page: {
          media: [
            {
              id: 5114,
              idMal: 5114,
              title: { english: "FMA:B" },
              coverImage: { large: "fma.jpg" },
            },
          ],
        },
      },
    });
    const out = await fillMissingCovers([
      { malId: 5114, status: "watching", progress: 1 },
      { malId: 9253, status: "plan", progress: 0 },
      { malId: 1, status: "plan", progress: 0, coverImage: "kept.jpg" },
    ]);
    expect(mockGql).toHaveBeenCalledTimes(1);
    expect(mockGql.mock.calls[0][1]).toEqual({ ids: [5114, 9253] });
    expect(out[0]).toMatchObject({
      coverImage: "fma.jpg",
      anilistId: 5114,
      titleEnglish: "FMA:B",
    });
    expect(out[1].coverImage).toBeUndefined();
    expect(out[2].coverImage).toBe("kept.jpg");
  });

  it("leaves entries alone when AniList fails", async () => {
    mockGql.mockRejectedValue(new Error("offline"));
    const out = await fillMissingCovers([
      { malId: 5114, status: "watching", progress: 1 },
    ]);
    expect(out[0].coverImage).toBeUndefined();
  });
});
