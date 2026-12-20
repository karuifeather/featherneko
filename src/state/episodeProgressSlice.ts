import { createSlice, PayloadAction } from '@reduxjs/toolkit';

/** Fraction of an episode that counts it as "watched / completed". */
export const COMPLETED_THRESHOLD = 0.9;
/** Also completed when this close to the end (only for episodes longer than 3 minutes). */
export const COMPLETED_REMAINING_SECONDS = 90;

interface EpisodeProgressState {
  /** Key: "malId-episodeNumber", value: resume position in seconds */
  byKey: Record<string, number>;
  /** Key: "malId-episodeNumber", value: total episode duration in seconds */
  durationByKey: Record<string, number>;
}

const initialState: EpisodeProgressState = {
  byKey: {},
  durationByKey: {},
};

function progressKey(malId: number, episodeNumber: number): string {
  return `${malId}-${episodeNumber}`;
}

/** Pure: is `seconds` of `duration` considered completed? Unknown duration -> false. */
export function isEpisodeCompleted(seconds: number, duration: number): boolean {
  if (!(duration > 0) || !(seconds > 0)) return false;
  if (seconds / duration >= COMPLETED_THRESHOLD) return true;
  return duration > 180 && duration - seconds <= COMPLETED_REMAINING_SECONDS;
}

/** Watch time that makes an episode count for Continue Watching / history / "Resume". */
export const MIN_WATCH_SECONDS = 60;
/** Short episodes: this fraction of the duration is enough (never less than MIN_WATCH_FLOOR_SECONDS). */
export const MIN_WATCH_FRACTION = 0.05;
export const MIN_WATCH_FLOOR_SECONDS = 10;

/**
 * Pure: has the user watched enough of an episode for it to count (not just a few-second sample)?
 * min(60s, 5% of duration) with a 10s floor; 60s when the duration is unknown.
 */
export function meetsWatchThreshold(seconds: number, duration: number): boolean {
  if (!(seconds > 0) || !Number.isFinite(seconds)) return false;
  const needed =
    duration > 0 && Number.isFinite(duration)
      ? Math.min(MIN_WATCH_SECONDS, Math.max(MIN_WATCH_FLOOR_SECONDS, duration * MIN_WATCH_FRACTION))
      : MIN_WATCH_SECONDS;
  return seconds >= needed;
}

/**
 * Pure: a saved Continue Watching entry that is only a short sample (saved before the threshold
 * existed). Entries without a position ("Up next" after finishing an episode) are kept.
 */
export function isSampledContinueEntry(
  entry: { malId: number; episodeNumber: number; progressSeconds?: number },
  durationByKey: Record<string, number> | undefined
): boolean {
  const p = entry.progressSeconds;
  if (p == null || !(p > 0)) return false;
  return !meetsWatchThreshold(p, durationByKey?.[progressKey(entry.malId, entry.episodeNumber)] ?? 0);
}

const episodeProgressSlice = createSlice({
  name: 'episodeProgress',
  initialState,
  reducers: {
    setEpisodeProgress: (
      state,
      action: PayloadAction<{ malId: number; episodeNumber: number; seconds: number }>
    ) => {
      const { malId, episodeNumber, seconds } = action.payload;
      if (seconds <= 0) return;
      if (!state.byKey) state.byKey = {};
      state.byKey[progressKey(malId, episodeNumber)] = seconds;
    },
    setEpisodeDuration: (
      state,
      action: PayloadAction<{ malId: number; episodeNumber: number; seconds: number }>
    ) => {
      const { malId, episodeNumber, seconds } = action.payload;
      if (!(seconds > 0) || !Number.isFinite(seconds)) return;
      // Persisted state from older versions has no durationByKey.
      if (!state.durationByKey) state.durationByKey = {};
      state.durationByKey[progressKey(malId, episodeNumber)] = seconds;
    },
    /** Drop one episode's resume position (e.g. a stale end-of-episode position). */
    clearEpisodeProgress: (state, action: PayloadAction<{ malId: number; episodeNumber: number }>) => {
      const { malId, episodeNumber } = action.payload;
      if (state.byKey) delete state.byKey[progressKey(malId, episodeNumber)];
    },
    clearProgressForAnime: (state, action: PayloadAction<number>) => {
      const malId = action.payload;
      Object.keys(state.byKey ?? {}).forEach((key) => {
        if (key.startsWith(`${malId}-`)) delete state.byKey[key];
      });
      Object.keys(state.durationByKey ?? {}).forEach((key) => {
        if (key.startsWith(`${malId}-`)) delete state.durationByKey[key];
      });
    },
  },
});

export const { setEpisodeProgress, setEpisodeDuration, clearEpisodeProgress, clearProgressForAnime } =
  episodeProgressSlice.actions;

/** Structural state shape so selectors don't import the store (avoids cycles). */
export interface ProgressSelectorState {
  episodeProgress?: { byKey?: Record<string, number>; durationByKey?: Record<string, number> };
  continueWatching?: { entries?: { malId: number; episodeNumber: number }[] };
  watchHistory?: { byAnime?: Record<string, number[]> };
}

export function selectEpisodeProgress(
  state: ProgressSelectorState,
  malId: number,
  episodeNumber: number
): number {
  const s = state.episodeProgress?.byKey?.[progressKey(malId, episodeNumber)];
  return typeof s === 'number' && s > 0 ? s : 0;
}

export function selectEpisodeDuration(
  state: ProgressSelectorState,
  malId: number,
  episodeNumber: number
): number {
  const d = state.episodeProgress?.durationByKey?.[progressKey(malId, episodeNumber)];
  return typeof d === 'number' && d > 0 ? d : 0;
}

/** 0..1, 0 when duration or progress unknown. */
export function selectEpisodeProgressFraction(
  state: ProgressSelectorState,
  malId: number,
  episodeNumber: number
): number {
  const dur = selectEpisodeDuration(state, malId, episodeNumber);
  if (!dur) return 0;
  const sec = selectEpisodeProgress(state, malId, episodeNumber);
  return Math.min(1, Math.max(0, sec / dur));
}

export interface ResumeInfo {
  episodeNumber: number;
  seconds: number;
  duration: number;
  fraction: number;
  remainingSeconds: number;
  /**
   * True when the most recently watched episode was completed, in which case
   * episodeNumber is the NEXT episode and seconds is 0.
   */
  isCompleted: boolean;
}

/** Pure resume computation (exported for tests). */
export function computeResumeInfo(
  byKey: Record<string, number>,
  durationByKey: Record<string, number>,
  malId: number,
  lastEpisode: number | null,
  watched: number[] | undefined
): ResumeInfo | null {
  let ep = lastEpisode;
  if (ep == null) {
    const prefix = `${malId}-`;
    for (const key of Object.keys(byKey)) {
      if (!key.startsWith(prefix)) continue;
      const n = Number(key.slice(prefix.length));
      // A few-second sample is not something to "Resume".
      if (!Number.isFinite(n) || !meetsWatchThreshold(byKey[key], durationByKey[key] ?? 0)) continue;
      if (ep == null || n > ep) ep = n;
    }
  }
  if (ep == null) {
    if (watched && watched.length > 0) {
      return {
        episodeNumber: Math.max(...watched) + 1,
        seconds: 0,
        duration: 0,
        fraction: 0,
        remainingSeconds: 0,
        isCompleted: true,
      };
    }
    return null;
  }
  const key = progressKey(malId, ep);
  const seconds = byKey[key] > 0 ? byKey[key] : 0;
  const duration = durationByKey[key] > 0 ? durationByKey[key] : 0;
  if (isEpisodeCompleted(seconds, duration)) {
    return {
      episodeNumber: ep + 1,
      seconds: 0,
      duration: 0,
      fraction: 0,
      remainingSeconds: 0,
      isCompleted: true,
    };
  }
  return {
    episodeNumber: ep,
    seconds,
    duration,
    fraction: duration ? Math.min(1, seconds / duration) : 0,
    remainingSeconds: duration ? Math.max(0, duration - seconds) : 0,
    isCompleted: false,
  };
}

const resumeMemo = new Map<
  number,
  { deps: unknown[]; value: ResumeInfo | null }
>();

/**
 * The episode the user should resume for an anime, or null if never watched.
 * Memoized per malId so it is safe to use directly with useSelector.
 */
export function selectResumeInfo(state: ProgressSelectorState, malId: number): ResumeInfo | null {
  const byKey = state.episodeProgress?.byKey ?? EMPTY;
  const durationByKey = state.episodeProgress?.durationByKey ?? EMPTY;
  const entries = state.continueWatching?.entries;
  const history = state.watchHistory?.byAnime?.[String(malId)];
  const deps = [byKey, durationByKey, entries, history];
  const hit = resumeMemo.get(malId);
  if (hit && hit.deps.every((d, i) => d === deps[i])) return hit.value;
  const cw = entries?.find((e) => e.malId === malId);
  const value = computeResumeInfo(byKey, durationByKey, malId, cw ? cw.episodeNumber : null, history);
  resumeMemo.set(malId, { deps, value });
  return value;
}

const EMPTY: Record<string, number> = {};

export default episodeProgressSlice.reducer;
