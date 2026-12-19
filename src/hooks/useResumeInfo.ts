import { useSelector, shallowEqual } from 'react-redux';
import {
  selectResumeInfo,
  selectEpisodeProgressFraction,
  selectEpisodeProgress,
  selectEpisodeDuration,
  type ProgressSelectorState,
} from '@/state/episodeProgressSlice';
import type { ResumeLike } from '@/utils/animeUi';

type AnyState = unknown;
const asProgressState = (s: AnyState) => s as ProgressSelectorState;

/** Resume info for an anime (null when never watched / unknown). */
export function useResumeInfo(malId: number | null | undefined): ResumeLike | null {
  return useSelector(
    (state: AnyState) => (malId ? (selectResumeInfo(asProgressState(state), malId) as ResumeLike | null) : null),
    shallowEqual
  );
}

/** 0..1 fraction watched for one episode. */
export function useEpisodeFraction(malId: number, episodeNumber: number): number {
  return useSelector((state: AnyState) =>
    malId && episodeNumber ? selectEpisodeProgressFraction(asProgressState(state), malId, episodeNumber) : 0
  );
}

export interface EpisodeProgressInfo {
  seconds: number;
  duration: number;
  fraction: number;
}

/** Seconds / duration / fraction for one episode (all 0 when unknown). */
export function useEpisodeProgressInfo(malId: number, episodeNumber: number): EpisodeProgressInfo {
  const seconds = useSelector((s: AnyState) =>
    malId && episodeNumber ? selectEpisodeProgress(asProgressState(s), malId, episodeNumber) : 0
  );
  const duration = useSelector((s: AnyState) =>
    malId && episodeNumber ? selectEpisodeDuration(asProgressState(s), malId, episodeNumber) : 0
  );
  const fraction = duration > 0 ? Math.min(1, seconds / duration) : 0;
  return { seconds, duration, fraction };
}
