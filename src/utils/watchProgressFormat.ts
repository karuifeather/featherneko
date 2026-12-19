/** Pure formatters for watch-progress UI (Continue watching list). */

/** Used when an episode's real duration hasn't been recorded yet. */
export const NOMINAL_EPISODE_DURATION_SEC = 24 * 60;

/** 0..1 progress; falls back to the nominal episode length when the duration is unknown. */
export function progressFraction(progressSeconds: number | undefined, durationSeconds: number | undefined): number {
  const p = progressSeconds ?? 0;
  if (!(p > 0)) return 0;
  const d = durationSeconds && durationSeconds > 0 ? durationSeconds : NOMINAL_EPISODE_DURATION_SEC;
  return Math.min(1, p / d);
}

/** "15m left" / "45s left"; null when the duration is unknown or nothing is left. */
export function formatTimeLeft(progressSeconds: number | undefined, durationSeconds: number | undefined): string | null {
  if (!durationSeconds || !(durationSeconds > 0)) return null;
  const left = Math.round(durationSeconds - (progressSeconds ?? 0));
  if (left <= 0) return null;
  if (left < 60) return `${left}s left`;
  const mins = Math.round(left / 60);
  if (mins < 60) return `${mins}m left`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m left` : `${h}h left`;
}

/** "Just now", "5m ago", "3h ago", "Yesterday", "4d ago", then a short date. */
export function formatLastWatched(timestampMs: number | undefined, now: number = Date.now()): string | null {
  if (!timestampMs || !(timestampMs > 0)) return null;
  const diff = Math.max(0, now - timestampMs);
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min}m ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d ago`;
  const d = new Date(timestampMs);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const sameYear = new Date(now).getFullYear() === d.getFullYear();
  return `${months[d.getMonth()]} ${d.getDate()}${sameYear ? '' : `, ${d.getFullYear()}`}`;
}
