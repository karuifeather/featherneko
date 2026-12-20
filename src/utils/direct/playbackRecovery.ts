/**
 * What to do when a direct / Kuhi stream fails to PLAY (it resolved, the decoder rejected it).
 *
 * A common cause is a stale provider show match: the persisted slug now points at another show,
 * season or a dead page, so the provider "resolves" streams that never play. Resolve-time failures
 * already re-resolve once (race.ts); playback failures used to only exclude the provider, so the
 * bad match stayed and a pinned provider was a dead end. Now:
 * - the failed provider's show match is dropped (guarded) so its next use re-resolves;
 * - a pinned provider gets exactly one re-resolve retry of its own;
 * - when nothing is left, the user gets a clear "try another source" message instead of a raw
 *   decoder error.
 *
 * Pure: unit tested in src/utils/__tests__/playbackRecovery.test.ts.
 */

export type PlaybackRecoveryAction =
  /** Next stream / quality from the same result. */
  | { kind: "next-stream"; index: number }
  /** Drop the provider's show match and resolve the same provider again (pinned provider). */
  | { kind: "reresolve-same" }
  /** Exclude the failed provider and race the rest (auto). */
  | { kind: "next-provider" }
  /** Nothing automatic left: show the error with `message`. */
  | { kind: "dead-end"; message: string };

export interface PlaybackFailureInput {
  /** 'auto' or the pinned provider id. */
  chosenProvider: string;
  /** Provider of the failed stream (null for Kuhi / unknown). */
  failedProvider: string | null;
  failedProviderName: string | null;
  selectedStreamIndex: number;
  streamCount: number;
  attempts: number;
  maxAttempts: number;
  /** A re-resolve retry was already spent on this provider for this episode. */
  reresolveUsed: boolean;
  /** Engine is 'direct' (Kuhi can't switch providers). */
  isDirect: boolean;
}

export function deadEndMessage(
  providerName: string | null,
  pinned: boolean,
): string {
  const who = providerName
    ? `${providerName} couldn't play this episode.`
    : "This source couldn't play this episode.";
  return pinned
    ? `${who} Tap Sources and pick another provider (or Auto).`
    : `${who} No other source worked. Tap Sources to pick one, or Retry.`;
}

export function planPlaybackFailure(
  input: PlaybackFailureInput,
): PlaybackRecoveryAction {
  const pinned = input.chosenProvider !== "auto";
  if (input.attempts >= input.maxAttempts) {
    return {
      kind: "dead-end",
      message: deadEndMessage(input.failedProviderName, pinned),
    };
  }
  const nextIdx = input.selectedStreamIndex + 1;
  if (nextIdx < input.streamCount)
    return { kind: "next-stream", index: nextIdx };
  if (!input.isDirect || !input.failedProvider) {
    return {
      kind: "dead-end",
      message: deadEndMessage(input.failedProviderName, pinned),
    };
  }
  if (pinned) {
    return input.reresolveUsed
      ? {
          kind: "dead-end",
          message: deadEndMessage(input.failedProviderName, true),
        }
      : { kind: "reresolve-same" };
  }
  return { kind: "next-provider" };
}
