/**
 * Regression tests for the episode-switch progress leak (notes/agy-findings.md P0): the outgoing
 * episode's position must never land on the incoming episode, on any switch path.
 */

// Jest cannot load RTK's ESM immer build here; minimal createSlice stand-in (mutating a clone).
jest.mock("@reduxjs/toolkit", () => ({
  createSlice: ({ name, initialState, reducers }: any) => {
    const actions: Record<string, any> = {};
    Object.keys(reducers).forEach((k) => {
      actions[k] = (payload: unknown) => ({ type: `${name}/${k}`, payload });
    });
    const reducer = (state: any = initialState, action: any) => {
      const key = String(action.type).split("/")[1];
      if (!reducers[key]) return state;
      const draft = JSON.parse(JSON.stringify(state));
      reducers[key](draft, action);
      return draft;
    };
    return { actions, reducer };
  },
}));

import React, { useCallback, useEffect, useMemo, useRef } from "react";
import TestRenderer, { act } from "react-test-renderer";
import {
  bindScopedCallbacks,
  buildEpisodeScope,
  decideInitialSeek,
  planProgressFlush,
  playerInstanceKey,
  shouldCompleteOnNext,
  type EpisodeScope,
  type NextEpisodeTrigger,
} from "../episodeSession";
import reducer, {
  clearEpisodeProgress,
  isEpisodeCompleted,
  meetsWatchThreshold,
  selectEpisodeProgress,
  setEpisodeProgress,
} from "@/state/episodeProgressSlice";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const EP_LEN = 1560;

describe("buildEpisodeScope", () => {
  it("prefers the episode's own series over the selected anime", () => {
    const s = buildEpisodeScope({
      episodeMalId: 1,
      animeMalId: 2,
      episodeNumber: 3,
      episodeId: "k3",
    });
    expect(s).toEqual({
      key: "1-3",
      malId: 1,
      episodeNumber: 3,
      episodeId: "k3",
    });
  });

  it("falls back to the anime and rejects incomplete input", () => {
    expect(
      buildEpisodeScope({ animeMalId: 2, episodeNumber: 1, episodeId: "a" })
        ?.key,
    ).toBe("2-1");
    expect(buildEpisodeScope({ episodeNumber: 1, episodeId: "a" })).toBeNull();
    expect(buildEpisodeScope({ animeMalId: 2, episodeId: "a" })).toBeNull();
    expect(buildEpisodeScope({ animeMalId: 2, episodeNumber: 1 })).toBeNull();
  });
});

describe("playerInstanceKey", () => {
  const ep1 = buildEpisodeScope({
    animeMalId: 5,
    episodeNumber: 1,
    episodeId: "x",
  });
  const ep2 = buildEpisodeScope({
    animeMalId: 5,
    episodeNumber: 2,
    episodeId: "x",
  });

  it("changes whenever the progress identity changes, even with the same episode id", () => {
    expect(playerInstanceKey(ep1, 0)).not.toBe(playerInstanceKey(ep2, 0));
  });

  it("changes on reload and is stable otherwise", () => {
    expect(playerInstanceKey(ep1, 0)).toBe(playerInstanceKey(ep1, 0));
    expect(playerInstanceKey(ep1, 0)).not.toBe(playerInstanceKey(ep1, 1));
    expect(playerInstanceKey(null, 0)).toBe("no-episode:0");
  });
});

describe("decideInitialSeek", () => {
  it("resumes a mid-episode position", () => {
    expect(
      decideInitialSeek({
        resumeSeconds: 600,
        storedDuration: EP_LEN,
        watched: false,
      }),
    ).toEqual({
      seekTo: 600,
      clearStalePosition: false,
    });
  });

  it("never seeks to the end; clears the stale position of an unwatched episode", () => {
    expect(
      decideInitialSeek({
        resumeSeconds: 1559.99,
        storedDuration: EP_LEN,
        watched: false,
      }),
    ).toEqual({
      seekTo: undefined,
      clearStalePosition: true,
    });
    // Watched: the end position is legitimate, keep it.
    expect(
      decideInitialSeek({
        resumeSeconds: 1500,
        storedDuration: EP_LEN,
        watched: true,
      }),
    ).toEqual({
      seekTo: undefined,
      clearStalePosition: false,
    });
  });

  it("passes the position on when the duration is unknown (the player re-checks it)", () => {
    expect(
      decideInitialSeek({
        resumeSeconds: 1469.9,
        storedDuration: 0,
        watched: false,
      }),
    ).toEqual({
      seekTo: 1469.9,
      clearStalePosition: false,
    });
  });

  it("starts from 0 for tiny positions without clearing", () => {
    expect(
      decideInitialSeek({
        resumeSeconds: 3,
        storedDuration: EP_LEN,
        watched: false,
      }),
    ).toEqual({
      seekTo: undefined,
      clearStalePosition: false,
    });
  });
});

describe("planProgressFlush", () => {
  const ep1 = buildEpisodeScope({
    animeMalId: 7,
    episodeNumber: 1,
    episodeId: "e1",
  }) as EpisodeScope;
  const base = {
    isCompleted: isEpisodeCompleted,
    meetsThreshold: meetsWatchThreshold,
    contextAnimeMalId: 7,
  };

  it("writes an outgoing player's flush to its own key with no side effects", () => {
    const plan = planProgressFlush({
      ...base,
      scope: ep1,
      currentScopeKey: "7-2",
      seconds: EP_LEN,
      duration: EP_LEN,
    });
    expect(plan).toEqual({
      progress: { malId: 7, episodeNumber: 1, seconds: EP_LEN },
      outcome: "own-position-only",
    });
  });

  it("ignores side effects when the context series was swapped", () => {
    const plan = planProgressFlush({
      ...base,
      contextAnimeMalId: 99,
      scope: ep1,
      currentScopeKey: "7-1",
      seconds: 600,
      duration: EP_LEN,
    });
    expect(plan.outcome).toBe("own-position-only");
  });

  it("classifies flushes of the selected episode", () => {
    const at = (seconds: number) =>
      planProgressFlush({
        ...base,
        scope: ep1,
        currentScopeKey: "7-1",
        seconds,
        duration: EP_LEN,
      }).outcome;
    expect(at(1500)).toBe("complete");
    expect(at(600)).toBe("continue-watching");
    expect(at(20)).toBe("sample");
  });
});

describe("clearEpisodeProgress", () => {
  it("removes one stale position only", () => {
    let s = reducer(
      undefined,
      setEpisodeProgress({ malId: 1, episodeNumber: 2, seconds: 1559 }),
    );
    s = reducer(
      s,
      setEpisodeProgress({ malId: 1, episodeNumber: 3, seconds: 100 }),
    );
    s = reducer(s, clearEpisodeProgress({ malId: 1, episodeNumber: 2 }));
    expect(selectEpisodeProgress({ episodeProgress: s }, 1, 2)).toBe(0);
    expect(selectEpisodeProgress({ episodeProgress: s }, 1, 3)).toBe(100);
  });
});

/**
 * Integration of the contract with React: a fake player keyed by playerInstanceKey that, like
 * VideoPlayerControls, reads callbacks through refs and flushes its position on unmount.
 */
describe("episode switch with a keyed player (regression)", () => {
  type Store = {
    byKey: Record<string, number>;
    watched: Set<string>;
    seeks: Record<string, number | undefined>;
  };

  function FakePlayer(props: {
    scopeKey: string;
    initialSeek: number | undefined;
    onProgress?: (t: number, d: number) => void;
    onEnded?: () => void;
    timeRef: { current: (t: number) => void };
    endRef: { current: () => void };
    store: Store;
  }) {
    const currentTime = useRef(0);
    const onProgressRef = useRef(props.onProgress);
    onProgressRef.current = props.onProgress;
    const onEndedRef = useRef(props.onEnded);
    onEndedRef.current = props.onEnded;
    props.store.seeks[props.scopeKey] = props.initialSeek;
    props.timeRef.current = (t) => {
      currentTime.current = t;
    };
    props.endRef.current = () => onEndedRef.current?.();
    useEffect(
      () => () => onProgressRef.current?.(currentTime.current, EP_LEN),
      [],
    );
    return null;
  }

  function Host(props: {
    episodeNumber: number;
    store: Store;
    timeRef: { current: (t: number) => void };
    endRef: { current: () => void };
  }) {
    const { store } = props;
    const scope = useMemo(
      () =>
        buildEpisodeScope({
          animeMalId: 42,
          episodeNumber: props.episodeNumber,
          episodeId: `k${props.episodeNumber}`,
        }),
      [props.episodeNumber],
    ) as EpisodeScope;
    const currentKey = useRef<string | null>(null);
    currentKey.current = scope.key;
    const onProgress = useCallback(
      (s: EpisodeScope, seconds: number, duration: number) => {
        const plan = planProgressFlush({
          scope: s,
          currentScopeKey: currentKey.current,
          contextAnimeMalId: 42,
          seconds,
          duration,
          isCompleted: isEpisodeCompleted,
          meetsThreshold: meetsWatchThreshold,
        });
        store.byKey[`${plan.progress.malId}-${plan.progress.episodeNumber}`] =
          plan.progress.seconds;
        if (plan.outcome === "complete") store.watched.add(s.key);
      },
      [store],
    );
    const callbacks = useMemo(
      () =>
        bindScopedCallbacks(scope, {
          onProgress,
          onDuration: () => {},
          onEnded: (s) => store.watched.add(s.key),
        }),
      [scope, onProgress, store],
    );
    const seek = decideInitialSeek({
      resumeSeconds: store.byKey[scope.key] ?? 0,
      storedDuration: 0,
      watched: store.watched.has(scope.key),
    }).seekTo;
    return React.createElement(FakePlayer, {
      key: playerInstanceKey(scope, 0),
      scopeKey: scope.key,
      initialSeek: seek,
      onProgress: callbacks.onProgress,
      onEnded: callbacks.onEnded,
      timeRef: props.timeRef,
      endRef: props.endRef,
      store,
    });
  }

  it("auto-next / manual switch: the outgoing end position stays on the outgoing episode", () => {
    const store: Store = { byKey: {}, watched: new Set(), seeks: {} };
    const timeRef: { current: (t: number) => void } = { current: () => {} };
    const endRef = { current: () => {} };
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(
        React.createElement(Host, { episodeNumber: 1, store, timeRef, endRef }),
      );
    });
    // Ep 1 plays to the end, then autoplay-next switches to Ep 2.
    act(() => {
      timeRef.current(EP_LEN);
      endRef.current();
    });
    act(() => {
      r.update(
        React.createElement(Host, { episodeNumber: 2, store, timeRef, endRef }),
      );
    });
    expect(store.byKey["42-1"]).toBe(EP_LEN);
    expect(store.byKey["42-2"]).toBeUndefined();
    expect(store.seeks["42-2"]).toBeUndefined();
    expect([...store.watched]).toEqual(["42-1"]);

    // Manual jump to Ep 5 mid-way through Ep 2: Ep 2 keeps its own position, Ep 5 starts at 0.
    act(() => timeRef.current(300));
    act(() => {
      r.update(
        React.createElement(Host, { episodeNumber: 5, store, timeRef, endRef }),
      );
    });
    expect(store.byKey["42-2"]).toBe(300);
    expect(store.byKey["42-5"]).toBeUndefined();
    expect(store.seeks["42-5"]).toBeUndefined();
    expect(store.watched.has("42-2")).toBe(false);
    expect(store.watched.has("42-5")).toBe(false);

    // Returning to Ep 2 resumes it at its own position.
    act(() => {
      r.update(
        React.createElement(Host, { episodeNumber: 2, store, timeRef, endRef }),
      );
    });
    expect(store.seeks["42-2"]).toBe(300);
    act(() => r.unmount());
  });
});

describe("shouldCompleteOnNext", () => {
  const LEN = 1440;
  const manual = (
    positionSeconds: number,
    durationSeconds = LEN,
  ): NextEpisodeTrigger => ({ auto: false, positionSeconds, durationSeconds });
  const done = (t: NextEpisodeTrigger | undefined, known = 0) =>
    shouldCompleteOnNext(t, known, isEpisodeCompleted);

  it("autoplay-next after the episode ended marks it watched", () => {
    expect(
      done({ auto: true, positionSeconds: LEN, durationSeconds: LEN }),
    ).toBe(true);
  });

  it("a manual Next before the completion threshold does not", () => {
    expect(done(manual(0))).toBe(false);
    expect(done(manual(600))).toBe(false);
    // Just under 90% (1296 s) with 150 s left.
    expect(done(manual(1290))).toBe(false);
  });

  it("a manual Next past the threshold (>= 90% or <= 90 s left) does", () => {
    expect(done(manual(LEN - 90))).toBe(true);
    expect(done(manual(Math.ceil(LEN * 0.9)))).toBe(true);
    // 10-min episode: 90 s left (85%) counts.
    expect(done(manual(510, 600))).toBe(true);
    expect(done(manual(500, 600))).toBe(false);
    // Short episode (<= 3 min): only the 90% rule applies.
    expect(done(manual(100, 170))).toBe(false);
    expect(done(manual(160, 170))).toBe(true);
  });

  it("falls back to the stored duration when the player has none, and never guesses", () => {
    expect(done(manual(LEN - 30, 0), LEN)).toBe(true);
    expect(done(manual(LEN - 30, 0), 0)).toBe(false);
    expect(done(undefined, LEN)).toBe(false);
  });
});
