export type SkipSegmentType = 'op' | 'ed' | 'recap' | 'mixed-op' | 'mixed-ed';

export interface SkipSegment {
  type: SkipSegmentType;
  start: number;
  end: number;
}

export const SEEK_STEP_SECONDS = 10;
export const NEXT_EPISODE_TAIL_SECONDS = 20;
export const AUTOPLAY_COUNTDOWN_SECONDS = 5;
export const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

/** Clamp a seek target into [0, duration] (duration <= 0 means unknown: only clamp at 0). */
export function clampSeek(target: number, duration: number): number {
  if (!Number.isFinite(target)) return 0;
  const lo = Math.max(0, target);
  return duration > 0 ? Math.min(lo, duration) : lo;
}

/** Segment containing time t (start inclusive, end exclusive), or null. */
export function findActiveSegment(
  segments: SkipSegment[] | undefined,
  t: number
): SkipSegment | null {
  if (!segments?.length) return null;
  for (const s of segments) {
    if (
      Number.isFinite(s.start) &&
      Number.isFinite(s.end) &&
      s.end > s.start &&
      t >= s.start &&
      t < s.end
    ) {
      return s;
    }
  }
  return null;
}

export function segmentKey(s: SkipSegment): string {
  return `${s.type}:${s.start}:${s.end}`;
}

export function segmentLabel(type: SkipSegmentType): string {
  switch (type) {
    case 'recap':
      return 'Skip Recap';
    case 'ed':
    case 'mixed-ed':
      return 'Skip Outro';
    default:
      return 'Skip Intro';
  }
}

export function isOutroSegment(s: SkipSegment | null): boolean {
  return s?.type === 'ed' || s?.type === 'mixed-ed';
}

/** Whether the "Next episode" pill should be visible. */
export function shouldShowNextEpisode(
  hasNext: boolean,
  segment: SkipSegment | null,
  currentTime: number,
  duration: number
): boolean {
  if (!hasNext) return false;
  if (isOutroSegment(segment)) return true;
  return duration > 0 && duration - currentTime <= NEXT_EPISODE_TAIL_SECONDS && currentTime > 0;
}

/** Resume positions at or below this are treated as "start from the beginning". */
export const RESUME_MIN_SECONDS = 5;
/** Never resume this close to (or past) the end: the player would immediately fire "ended". */
export const RESUME_END_GUARD_SECONDS = 5;
/** Mirrors episodeProgressSlice completion rules (kept local so this module stays dependency-free). */
const RESUME_COMPLETED_FRACTION = 0.9;
const RESUME_COMPLETED_REMAINING_SECONDS = 90;

/**
 * Whether a stored resume position should be ignored (start at 0 instead).
 * Guards against seeking a freshly loaded episode straight to its end, which would
 * immediately fire "ended" and cascade through autoplay-next.
 * duration <= 0 / non-finite means unknown: only the minimum-position rule applies.
 */
export function shouldSkipResumeSeek(resumeSeconds: number | null | undefined, duration: number): boolean {
  if (resumeSeconds == null || !Number.isFinite(resumeSeconds) || resumeSeconds <= RESUME_MIN_SECONDS) {
    return true;
  }
  if (!(duration > 0) || !Number.isFinite(duration)) return false;
  if (resumeSeconds >= duration - RESUME_END_GUARD_SECONDS) return true;
  if (resumeSeconds / duration >= RESUME_COMPLETED_FRACTION) return true;
  return duration > 180 && duration - resumeSeconds <= RESUME_COMPLETED_REMAINING_SECONDS;
}

/** Seconds remaining (whole, ceil) for a countdown that started at startedAt. Never below 0. */
export function countdownRemaining(
  startedAt: number,
  now: number,
  total: number = AUTOPLAY_COUNTDOWN_SECONDS
): number {
  const elapsed = Math.max(0, (now - startedAt) / 1000);
  return Math.max(0, Math.ceil(total - elapsed));
}

/** Horizontal drag -> seek target. A full-width drag covers up to 240s of video. */
export function scrubTarget(
  startTime: number,
  dx: number,
  width: number,
  duration: number
): number {
  if (width <= 0) return clampSeek(startTime, duration);
  const span = duration > 0 ? Math.min(duration, 240) : 240;
  return clampSeek(startTime + (dx / width) * span, duration);
}

/** Vertical drag (dy negative = up) -> volume 0..1. Full swipe over 80% of height. */
export function volumeFromDrag(startVolume: number, dy: number, height: number): number {
  if (height <= 0) return startVolume;
  const v = startVolume - dy / (height * 0.8);
  return Math.max(0, Math.min(1, v));
}

/** Vertical drag (dy negative = up) -> brightness 0..1. Same curve as volume. */
export function brightnessFromDrag(startBrightness: number, dy: number, height: number): number {
  return volumeFromDrag(startBrightness, dy, height);
}

export type TapZone = 'left' | 'center' | 'right';

export function tapZone(x: number, width: number): TapZone {
  if (width <= 0) return 'center';
  const r = x / width;
  if (r < 0.4) return 'left';
  if (r > 0.6) return 'right';
  return 'center';
}

export const DOUBLE_TAP_MS = 300;
export const MULTI_TAP_WINDOW_MS = 700;

export interface TapState {
  lastTapAt: number;
  lastZone: TapZone;
  multiUntil: number;
}

/**
 * Classify a tap. Single taps are reported immediately (no 300ms wait); a second tap in the
 * same zone within DOUBLE_TAP_MS (or more side taps inside the multi-tap window) is a double.
 * Returns the next tap state alongside the kind.
 */
export function classifyTap(
  state: TapState,
  now: number,
  zone: TapZone
): { kind: 'single' | 'double'; next: TapState } {
  const inMulti = now < state.multiUntil && zone === state.lastZone && zone !== 'center';
  const isDouble = inMulti || (now - state.lastTapAt <= DOUBLE_TAP_MS && zone === state.lastZone);
  if (isDouble) {
    return {
      kind: 'double',
      next: {
        lastTapAt: zone === 'center' ? 0 : now,
        lastZone: zone,
        multiUntil: zone === 'center' ? 0 : now + MULTI_TAP_WINDOW_MS,
      },
    };
  }
  return { kind: 'single', next: { lastTapAt: now, lastZone: zone, multiUntil: 0 } };
}

/**
 * Map a native `playingChange` event to the UI's play/pause state, or null to keep it.
 * expo-video reports ExoPlayer/AVPlayer `isPlaying`, which drops to false while rebuffering even
 * though playback is still wanted. Treating that as "paused" flips the centre button to Play, so
 * tapping it calls play() instead of pause(). Only a non-playing event outside of loading
 * (user/hardware pause, end, error) means the player is really paused.
 */
export function playingStateFromNative(isPlaying: boolean, status: string | undefined): boolean | null {
  if (isPlaying) return true;
  return status === 'loading' ? null : false;
}

/** Scrubber x position -> time (clamped to [0, duration]). */
export function scrubberXToTime(x: number, width: number, duration: number): number {
  if (!(width > 0) || !(duration > 0)) return 0;
  return clampSeek((Math.max(0, Math.min(x, width)) / width) * duration, duration);
}

/** Typical anime OP length; used by the manual skip chip when AniSkip has no intro. */
export const MANUAL_INTRO_SKIP_SECONDS = 85;
const MANUAL_SKIP_MIN_T = 3;
const MANUAL_SKIP_MAX_T = 300;
const MANUAL_SKIP_MIN_DURATION = 600;

/**
 * Show a "+85s" skip chip only when AniSkip has resolved without an intro segment, we're in the
 * first few minutes of a full-length episode, no other segment is active, and it wasn't dismissed.
 */
export function shouldShowManualIntroSkip(params: {
  segments: SkipSegment[] | undefined;
  segmentsResolved: boolean;
  currentTime: number;
  duration: number;
  dismissed: boolean;
}): boolean {
  const { segments, segmentsResolved, currentTime, duration, dismissed } = params;
  if (!segmentsResolved || dismissed) return false;
  if (segments?.some((s) => s.type === 'op' || s.type === 'mixed-op')) return false;
  if (findActiveSegment(segments, currentTime)) return false;
  if (!(duration >= MANUAL_SKIP_MIN_DURATION)) return false;
  return currentTime >= MANUAL_SKIP_MIN_T && currentTime <= MANUAL_SKIP_MAX_T;
}
