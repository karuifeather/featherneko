/** Display formatters for the Cache Insights screen. */

export function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

export function formatMs(ms: number): string {
  if (ms >= 60_000) return `~${Math.round(ms / 60_000)} min`;
  if (ms >= 1_000) return `~${(ms / 1_000).toFixed(1)} s`;
  return `~${Math.round(ms)} ms`;
}

export function formatBytes(b: number): string {
  if (b >= 1_048_576) return `${(b / 1_048_576).toFixed(1)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${Math.round(b)} B`;
}

export function formatCountdown(ms: number): string {
  const s = Math.ceil(ms / 1000);
  if (s >= 60) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${s}s`;
}

export function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

export function formatRelativeTime(ms: number): string {
  if (ms < 60_000) return 'just now';
  const min = Math.floor(ms / 60_000);
  return min === 1 ? '1 min ago' : `${min} min ago`;
}
