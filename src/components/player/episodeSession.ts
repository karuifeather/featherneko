/**
 * Per-episode playback session: the identity a player instance is bound to, and the pure
 * decisions made around it (initial seek, where a progress flush goes).
 *
 * Why this exists: switching episodes (manual tap, autoplay-next, skip-filler next, resume from
 * Continue Watching) used to leak the outgoing episode's position into the incoming one. The
 * outgoing player's unmount flush was written under the new episode's key; the new player then
 * resumed at the old episode's end, fired "ended" instantly, and cascaded through autoplay-next
 * (observed: Ep 2 -> Ep 8, every episode marked watched).
 *
 * The rules that prevent it, all enforced here:
 * 1. A player instance is keyed by its episode scope (playerInstanceKey), so every switch path
 *    remounts it with fresh state.
 * 2. Callbacks are bound to the scope the player was mounted for (bindScopedCallbacks), so a late
 *    flush can only ever write the episode it belongs to.
 * 3. A flush from a scope that is no longer selected records its own position and nothing else
 *    (planProgressFlush): no Continue Watching / completion side effects for the new episode.
 * 4. A resume position at or near the end is never sought to (decideInitialSeek), and a stale one
 *    (episode not watched) is cleared so it can't poison later visits.
 *
 * Pure, no React / RN imports: unit tested in __tests__/episodeSession.test.ts.
 */

import { RESUME_MIN_SECONDS, shouldSkipResumeSeek } from "./playerLogic";

export interface EpisodeScope {
  /** `${malId}-${episodeNumber}`: the same key episode progress is stored under. */
  key: string;
  malId: number;
  episodeNumber: number;
  episodeId: string;
}

/** Same key format as episodeProgressSlice (kept local so this module stays dependency-free). */
export function episodeProgressKey(
  malId: number,
  episodeNumber: number,
): string {
  return `${malId}-${episodeNumber}`;
}

/**
 * The scope of the selected episode. The episode's own series wins over the selected anime: a
 * details page pushed over the player can swap the selected anime while this episode plays.
 */
export function buildEpisodeScope(input: {
  episodeMalId?: number | null;
  animeMalId?: number | null;
  episodeNumber?: number | null;
  episodeId?: string | null;
}): EpisodeScope | null {
  const malId = (input.episodeMalId ?? input.animeMalId) || null;
  const { episodeNumber, episodeId } = input;
  if (
    !malId ||
    episodeNumber == null ||
    !Number.isFinite(episodeNumber) ||
    !episodeId
  )
    return null;
  return {
    key: episodeProgressKey(malId, episodeNumber),
    malId,
    episodeNumber,
    episodeId,
  };
}

/**
 * React key for the player instance. Includes the progress key (not only the episode id) so the
 * player always remounts when the identity its progress is written under changes, and the reload
 * nonce so a same-stream reload starts from clean state too.
 */
export function playerInstanceKey(
  scope: EpisodeScope | null,
  reloadNonce: number,
): string {
  return scope
    ? `${scope.key}:${scope.episodeId}:${reloadNonce}`
    : `no-episode:${reloadNonce}`;
}

export interface InitialSeekDecision {
  /** Seconds to resume at, or undefined to start from the beginning. */
  seekTo: number | undefined;
  /**
   * The stored position is at / near the end of an episode that is not marked watched: a stale
   * (possibly leaked) position. The caller should clear it.
   */
  clearStalePosition: boolean;
}

/**
 * Where a freshly mounted player should start. `storedDuration` 0 = unknown: the position is
 * passed on and the player re-checks it against the real duration before seeking (applyInitialSeek).
 */
export function decideInitialSeek(input: {
  resumeSeconds: number;
  storedDuration: number;
  watched: boolean;
}): InitialSeekDecision {
  const { resumeSeconds, storedDuration, watched } = input;
  if (shouldSkipResumeSeek(resumeSeconds, storedDuration)) {
    const nearEnd = resumeSeconds > RESUME_MIN_SECONDS && storedDuration > 0;
    return { seekTo: undefined, clearStalePosition: nearEnd && !watched };
  }
  return { seekTo: resumeSeconds, clearStalePosition: false };
}

export type FlushOutcome =
  /** Scope no longer selected (or series swapped): record its own position only. */
  | "own-position-only"
  /** Finished: mark watched / advance Continue Watching. */
  | "complete"
  /** Watched enough to show in Continue Watching. */
  | "continue-watching"
  /** A few-second sample: position only. */
  | "sample";

export interface FlushPlan {
  progress: { malId: number; episodeNumber: number; seconds: number };
  outcome: FlushOutcome;
}

/**
 * What one progress flush from a player bound to `scope` may do. The position always goes to the
 * scope's own key; side effects only happen when that scope is still the selected one.
 */
export function planProgressFlush(input: {
  scope: EpisodeScope;
  currentScopeKey: string | null;
  /** malId of the anime currently in context (metadata for side effects), if any. */
  contextAnimeMalId: number | null;
  seconds: number;
  duration: number;
  isCompleted: (seconds: number, duration: number) => boolean;
  meetsThreshold: (seconds: number, duration: number) => boolean;
}): FlushPlan {
  const { scope, seconds, duration } = input;
  const progress = {
    malId: scope.malId,
    episodeNumber: scope.episodeNumber,
    seconds,
  };
  if (
    input.currentScopeKey !== scope.key ||
    input.contextAnimeMalId !== scope.malId
  ) {
    return { progress, outcome: "own-position-only" };
  }
  if (input.isCompleted(seconds, duration))
    return { progress, outcome: "complete" };
  if (!input.meetsThreshold(seconds, duration))
    return { progress, outcome: "sample" };
  return { progress, outcome: "continue-watching" };
}

export interface ScopedPlayerHandlers {
  onProgress: (scope: EpisodeScope, seconds: number, duration: number) => void;
  onDuration: (scope: EpisodeScope, seconds: number) => void;
  onEnded: (scope: EpisodeScope) => void;
}

/** Player callbacks frozen to `scope`: whatever happens later, they only ever name this episode. */
export function bindScopedCallbacks(
  scope: EpisodeScope,
  handlers: ScopedPlayerHandlers,
) {
  return {
    onProgress: (seconds: number, duration: number) =>
      handlers.onProgress(scope, seconds, duration),
    onDuration: (seconds: number) => handlers.onDuration(scope, seconds),
    onEnded: () => handlers.onEnded(scope),
  };
}

/** How "next episode" was triggered, with the outgoing player's live position. */
export interface NextEpisodeTrigger {
  /** True for autoplay-next after the episode ended; false for a press of the Next pill. */
  auto: boolean;
  positionSeconds: number;
  durationSeconds: number;
}

/**
 * Should going to the next episode mark the current one watched? Autoplay-next only runs after
 * the episode ended, so yes. A manual Next only when the completion threshold was reached (>= 90%,
 * or <= 90 s left on episodes over 3 min); skipping ahead doesn't count as watching. The player's
 * duration wins; `knownDuration` (stored for the episode) covers a player that hasn't reported one.
 */
export function shouldCompleteOnNext(
  trigger: NextEpisodeTrigger | undefined,
  knownDuration: number,
  isCompleted: (seconds: number, duration: number) => boolean,
): boolean {
  if (!trigger) return false;
  if (trigger.auto) return true;
  const duration =
    trigger.durationSeconds > 0 ? trigger.durationSeconds : knownDuration;
  return isCompleted(trigger.positionSeconds, duration);
}
