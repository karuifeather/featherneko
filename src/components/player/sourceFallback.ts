/** Pure rules for automatic stream / provider fallback. */

/**
 * Playback errors reported while the app is not in the foreground are deferred (and the same
 * stream is reloaded on return) instead of triggering a source switch.
 */
export function shouldDeferPlaybackError(
  appState: string | null | undefined,
  pictureInPicture = false
): boolean {
  // In picture-in-picture the user is still watching: a failure there is a real failure.
  if (pictureInPicture) return false;
  return appState != null && appState !== 'active';
}

/** Brief notice after an automatic fallback succeeded, e.g. "Switched to AniKoto — AniZone failed". */
export function describeAutoSwitch(failed: string | null | undefined, now: string | null | undefined): string {
  const from = failed?.trim() || null;
  const to = now?.trim() || null;
  if (to && from && to !== from) return `Switched to ${to} — ${from} failed`;
  if (to && !from) return `Switched to ${to} — previous source failed`;
  if (to) return `Switched to another ${to} stream — the previous one failed`;
  return from ? `Switched source — ${from} failed` : 'Switched source — the previous one failed';
}
