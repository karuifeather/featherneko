/**
 * Recovery after a direct stream fails to play: stale show matches are dropped (guarded), a pinned
 * provider gets one re-resolve, and exhausted recovery ends in a clear "try another source" hint.
 */

jest.mock("react-native", () => ({ Platform: { OS: "android" } }));

import {
  deadEndMessage,
  planPlaybackFailure,
  type PlaybackFailureInput,
} from "../direct/playbackRecovery";
import {
  getShowMatch,
  invalidateShowMatchAfterPlaybackFailure,
  INVALIDATE_GUARD_MS,
  resetShowMatchStateForTests,
  setShowMatch,
} from "../direct/showMatchCache";
import { forgetDirectShowMatch } from "../direct/race";

const base: PlaybackFailureInput = {
  chosenProvider: "auto",
  failedProvider: "anizone",
  failedProviderName: "AniZone",
  selectedStreamIndex: 0,
  streamCount: 1,
  attempts: 0,
  maxAttempts: 4,
  reresolveUsed: false,
  isDirect: true,
};

describe("planPlaybackFailure", () => {
  it("tries the next stream of the same result first", () => {
    expect(planPlaybackFailure({ ...base, streamCount: 3 })).toEqual({
      kind: "next-stream",
      index: 1,
    });
  });

  it("auto: moves on to the next provider", () => {
    expect(planPlaybackFailure(base)).toEqual({ kind: "next-provider" });
  });

  it("pinned: re-resolves the same provider once, then ends with a clear hint", () => {
    const pinned = { ...base, chosenProvider: "anizone" };
    expect(planPlaybackFailure(pinned)).toEqual({ kind: "reresolve-same" });
    const end = planPlaybackFailure({ ...pinned, reresolveUsed: true });
    expect(end.kind).toBe("dead-end");
    expect(end.kind === "dead-end" && end.message).toContain("AniZone");
    expect(end.kind === "dead-end" && end.message).toContain("Sources");
  });

  it("ends when attempts are exhausted or the engine cannot switch providers", () => {
    expect(planPlaybackFailure({ ...base, attempts: 4 }).kind).toBe("dead-end");
    expect(
      planPlaybackFailure({ ...base, isDirect: false, failedProvider: null })
        .kind,
    ).toBe("dead-end");
  });

  it("names an unknown source generically", () => {
    expect(deadEndMessage(null, false)).toMatch(
      /^This source couldn't play this episode\./,
    );
  });
});

describe("show match invalidation after playback failure", () => {
  beforeEach(() => resetShowMatchStateForTests());

  it("drops the match even if it was not just served from cache, once per guard window", async () => {
    const key = "np:anizone:1";
    await setShowMatch(key, { slug: "wrong-show" });
    expect(await invalidateShowMatchAfterPlaybackFailure(key, 1_000)).toBe(
      true,
    );
    expect(await getShowMatch(key, { markServed: false })).toBeNull();

    await setShowMatch(key, { slug: "resolved-again" });
    expect(await invalidateShowMatchAfterPlaybackFailure(key, 2_000)).toBe(
      false,
    );
    expect(await getShowMatch(key, { markServed: false })).toEqual({
      slug: "resolved-again",
    });
    expect(
      await invalidateShowMatchAfterPlaybackFailure(
        key,
        1_000 + INVALIDATE_GUARD_MS + 1,
      ),
    ).toBe(true);
  });

  it("forgetDirectShowMatch targets the provider + show key", async () => {
    await setShowMatch("np:kaa:21", { slug: "x" });
    await setShowMatch("np:anizone:21", { slug: "y" });
    expect(await forgetDirectShowMatch("kaa", 21)).toBe(true);
    expect(await getShowMatch("np:kaa:21", { markServed: false })).toBeNull();
    expect(await getShowMatch("np:anizone:21", { markServed: false })).toEqual({
      slug: "y",
    });
  });
});
