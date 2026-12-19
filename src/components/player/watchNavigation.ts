/**
 * Pure navigation rules for the single watch screen (app/(root)/anime/watch-episode).
 *
 * Invariants:
 * - There is at most ONE watch route in the stack (the layout marks it `dangerouslySingular`).
 * - Going back NEVER changes what is playing: a new episode only starts on an explicit tap,
 *   which carries a fresh `launchId` in the route params.
 */

export const WATCH_ROUTE = '/(root)/anime/watch-episode';

/** Raw route params as expo-router hands them to the watch screen. */
export interface WatchRouteParams {
  malId?: string | string[];
  episodeNumber?: string | string[];
  resumeSeconds?: string | string[];
  launchId?: string | string[];
}

/** Parsed, validated watch request. */
export interface WatchTarget {
  malId: number;
  episodeNumber: number;
  /** Explicit resume position; null = use whatever progress is stored. */
  resumeSeconds: number | null;
  /** Unique per explicit tap; null for links that only identify the episode (e.g. mini player). */
  launchId: string | null;
}

/** What the player is currently playing (frozen session identity). */
export interface PlayingIdentity {
  malId: number;
  episodeNumber: number;
}

const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

const toPositiveInt = (v: string | undefined): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 ? n : null;
};

export function parseWatchParams(params: WatchRouteParams | null | undefined): WatchTarget | null {
  if (!params) return null;
  const malId = toPositiveInt(first(params.malId));
  const episodeNumber = toPositiveInt(first(params.episodeNumber));
  if (malId == null || episodeNumber == null) return null;
  const rawResume = first(params.resumeSeconds);
  const seconds = rawResume != null && rawResume !== '' ? Number(rawResume) : NaN;
  const launchId = first(params.launchId);
  return {
    malId,
    episodeNumber,
    resumeSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : null,
    launchId: launchId ? launchId : null,
  };
}

export function buildWatchHref(target: {
  malId: number;
  episodeNumber: number;
  resumeSeconds?: number | null;
  launchId?: string | null;
}): string {
  const parts = [`malId=${target.malId}`, `episodeNumber=${target.episodeNumber}`];
  if (target.resumeSeconds != null && target.resumeSeconds > 0) {
    parts.push(`resumeSeconds=${Math.floor(target.resumeSeconds)}`);
  }
  if (target.launchId) parts.push(`launchId=${encodeURIComponent(target.launchId)}`);
  return `${WATCH_ROUTE}?${parts.join('&')}`;
}

let launchSeq = 0;
/** Unique id for one explicit "play this" tap. */
export function newLaunchId(now: number = Date.now()): string {
  launchSeq = (launchSeq + 1) % 1_000_000;
  return `${now.toString(36)}${launchSeq.toString(36)}`;
}

export const isSameEpisode = (
  a: PlayingIdentity | null | undefined,
  b: PlayingIdentity | null | undefined
): boolean => !!a && !!b && a.malId === b.malId && a.episodeNumber === b.episodeNumber;

/**
 * - launch:  start the target episode.
 * - restore: show what is already playing (put its series back in context), never restart it.
 * - expand:  just show the watch UI (a launch for this target is already in flight).
 * - dismiss: stale watch screen with nothing playing; leave it instead of starting playback.
 */
export type WatchFocusDecision = 'launch' | 'restore' | 'expand' | 'dismiss';

export interface WatchFocusInput {
  target: WatchTarget | null;
  playing: PlayingIdentity | null;
  /** The launch the player session most recently started (set by a tap before navigating). */
  activeLaunchId: string | null;
  /** The request this watch route instance already handled on an earlier focus (null = none yet). */
  consumed: { launchId: string | null } | null;
}

/** Decide what focusing the watch screen does. Pure. */
export function decideWatchFocus({
  target,
  playing,
  activeLaunchId,
  consumed,
}: WatchFocusInput): WatchFocusDecision {
  if (!target) return playing ? 'restore' : 'expand';
  // The tap that navigated here already started this launch: don't start it twice.
  if (target.launchId && target.launchId === activeLaunchId && consumed?.launchId !== target.launchId) {
    return 'expand';
  }
  // A tap launchId that is not the session's latest launch is history, e.g. web back/forward
  // replaying an older watch URL into the singular route. Never let it swap what is playing.
  if (target.launchId && activeLaunchId && target.launchId !== activeLaunchId) {
    return playing ? 'restore' : 'dismiss';
  }
  // Re-focus (back) of a watch screen whose request was already handled: params are history now.
  if (consumed && (target.launchId == null || consumed.launchId === target.launchId)) {
    return playing ? 'restore' : 'dismiss';
  }
  if (isSameEpisode(playing, target)) return 'restore';
  return 'launch';
}
