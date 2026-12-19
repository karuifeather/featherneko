// Jest cannot load RTK's ESM immer build here; minimal createSlice stand-in (mutating a clone).
jest.mock('@reduxjs/toolkit', () => ({
  createSlice: ({ name, initialState, reducers }: any) => {
    const actions: Record<string, any> = {};
    Object.keys(reducers).forEach((k) => {
      actions[k] = (payload: unknown) => ({ type: `${name}/${k}`, payload });
    });
    const reducer = (state: any = initialState, action: any) => {
      const key = String(action.type).split('/')[1];
      if (!reducers[key]) return state;
      const draft = JSON.parse(JSON.stringify(state));
      reducers[key](draft, action);
      return draft;
    };
    return { actions, reducer };
  },
}));

import reducer, {
  COMPLETED_THRESHOLD,
  computeResumeInfo,
  isEpisodeCompleted,
  isSampledContinueEntry,
  meetsWatchThreshold,
  selectEpisodeDuration,
  selectEpisodeProgressFraction,
  selectResumeInfo,
  setEpisodeDuration,
  setEpisodeProgress,
} from '../episodeProgressSlice';
import { buildWatchCta } from '@/utils/animeUi';

const mk = (byKey: Record<string, number>, durationByKey: Record<string, number>, extra = {}) => ({
  episodeProgress: { byKey, durationByKey },
  ...extra,
});

describe('episode progress', () => {
  it('threshold is 0.9', () => expect(COMPLETED_THRESHOLD).toBe(0.9));

  it('isEpisodeCompleted', () => {
    expect(isEpisodeCompleted(0, 1400)).toBe(false);
    expect(isEpisodeCompleted(1300, 0)).toBe(false);
    expect(isEpisodeCompleted(1260, 1400)).toBe(true); // 90%
    expect(isEpisodeCompleted(1320, 1440)).toBe(true); // within 90s of end
    expect(isEpisodeCompleted(600, 1400)).toBe(false);
    expect(isEpisodeCompleted(100, 150)).toBe(false); // short clip uses fraction only
  });

  it('reducer handles missing durationByKey (old persisted state)', () => {
    const old = { byKey: { '1-1': 10 } } as never;
    const next = reducer(old, setEpisodeDuration({ malId: 1, episodeNumber: 1, seconds: 1400 }));
    expect(next.durationByKey['1-1']).toBe(1400);
    expect(selectEpisodeDuration({ episodeProgress: old }, 1, 1)).toBe(0);
  });

  it('fraction', () => {
    let st = reducer(undefined as never, setEpisodeProgress({ malId: 1, episodeNumber: 2, seconds: 350 }));
    st = reducer(st, setEpisodeDuration({ malId: 1, episodeNumber: 2, seconds: 1400 }));
    expect(selectEpisodeProgressFraction({ episodeProgress: st }, 1, 2)).toBeCloseTo(0.25);
    expect(selectEpisodeProgressFraction({ episodeProgress: st }, 1, 3)).toBe(0);
  });

  it('resume: never watched -> null', () => {
    expect(computeResumeInfo({}, {}, 5, null, undefined)).toBeNull();
    expect(selectResumeInfo(mk({}, {}), 5)).toBeNull();
  });

  it('resume: in-progress episode', () => {
    const r = computeResumeInfo({ '5-3': 300 }, { '5-3': 1200 }, 5, 3, undefined)!;
    expect(r).toMatchObject({ episodeNumber: 3, seconds: 300, duration: 1200, remainingSeconds: 900, isCompleted: false });
    expect(r.fraction).toBeCloseTo(0.25);
  });

  it('resume: completed episode advances to next', () => {
    const r = computeResumeInfo({ '5-3': 1150 }, { '5-3': 1200 }, 5, 3, undefined)!;
    expect(r).toMatchObject({ episodeNumber: 4, seconds: 0, isCompleted: true });
  });

  it('resume: watched history (no progress) points at the next episode', () => {
    expect(computeResumeInfo({}, {}, 5, null, [1, 2])).toMatchObject({ episodeNumber: 3, isCompleted: true });
  });

  it('resume: picks continue-watching episode, falls back to highest progress', () => {
    const state = mk({ '5-2': 100, '5-4': 50 }, {}, { continueWatching: { entries: [{ malId: 5, episodeNumber: 2 }] } });
    expect(selectResumeInfo(state, 5)!.episodeNumber).toBe(2);
    expect(selectResumeInfo(mk({ '6-2': 100, '6-4': 90 }, {}), 6)!.episodeNumber).toBe(4);
  });

  it('selectResumeInfo is memoized', () => {
    const state = mk({ '7-1': 10 }, { '7-1': 1000 });
    expect(selectResumeInfo(state, 7)).toBe(selectResumeInfo(state, 7));
  });
});

describe('resume -> Watch CTA (single source of truth for the next episode)', () => {
  it('does not skip an episode', () => {
    const cta = (byKey: Record<string, number>, dur: Record<string, number>, last: number | null, watched?: number[]) =>
      buildWatchCta(computeResumeInfo(byKey, dur, 1, last, watched), 12);
    // No progress yet -> Ep 1.
    expect(cta({}, {}, null)).toMatchObject({ label: 'Start Ep 1', episodeNumber: 1, kind: 'start' });
    // Ep 1-2 marked watched -> Ep 3 (was Ep 4).
    expect(cta({}, {}, null, [1, 2])).toMatchObject({ label: 'Watch next: Ep 3', episodeNumber: 3, kind: 'next' });
    // Ep 5 finished in the player -> Ep 6 (was Ep 7).
    expect(cta({ '1-5': 1400 }, { '1-5': 1440 }, 5)).toMatchObject({ episodeNumber: 6, kind: 'next' });
    // Partially watched Ep 5 -> resume Ep 5.
    expect(cta({ '1-5': 600 }, { '1-5': 1440 }, 5)).toMatchObject({
      episodeNumber: 5,
      resumeSeconds: 600,
      kind: 'resume',
    });
    // Ep 11 done -> Ep 12; last episode done -> rewatch from Ep 1.
    expect(cta({}, {}, null, [11]).episodeNumber).toBe(12);
    expect(cta({}, {}, null, [1, 12])).toMatchObject({ episodeNumber: 1, kind: 'rewatch' });
    expect(cta({ '1-12': 1440 }, { '1-12': 1440 }, 12)).toMatchObject({ episodeNumber: 1, kind: 'rewatch' });
  });
});

describe('meetsWatchThreshold', () => {
  it('ignores short samples of a normal episode (60s needed)', () => {
    expect(meetsWatchThreshold(10, 1559)).toBe(false);
    expect(meetsWatchThreshold(59, 1559)).toBe(false);
    expect(meetsWatchThreshold(60, 1559)).toBe(true);
  });
  it('uses 5% of short episodes, with a 10s floor', () => {
    expect(meetsWatchThreshold(12, 300)).toBe(false);
    expect(meetsWatchThreshold(15, 300)).toBe(true);
    expect(meetsWatchThreshold(9, 60)).toBe(false);
    expect(meetsWatchThreshold(10, 60)).toBe(true);
  });
  it('needs 60s when the duration is unknown', () => {
    expect(meetsWatchThreshold(30, 0)).toBe(false);
    expect(meetsWatchThreshold(60, 0)).toBe(true);
    expect(meetsWatchThreshold(0, 0)).toBe(false);
  });
  it('a sampled episode is not offered as "Resume"', () => {
    expect(computeResumeInfo({ '9-2': 10 }, { '9-2': 1500 }, 9, null, undefined)).toBeNull();
    expect(computeResumeInfo({ '9-2': 120 }, { '9-2': 1500 }, 9, null, undefined)?.episodeNumber).toBe(2);
  });
});

describe('isSampledContinueEntry', () => {
  it('flags short samples, keeps real progress and "Up next" entries', () => {
    const dur = { '3-1': 1559 };
    expect(isSampledContinueEntry({ malId: 3, episodeNumber: 1, progressSeconds: 10 }, dur)).toBe(true);
    expect(isSampledContinueEntry({ malId: 3, episodeNumber: 1, progressSeconds: 300 }, dur)).toBe(false);
    expect(isSampledContinueEntry({ malId: 3, episodeNumber: 2 }, dur)).toBe(false);
    expect(isSampledContinueEntry({ malId: 3, episodeNumber: 2, progressSeconds: 20 }, undefined)).toBe(true);
  });
});
