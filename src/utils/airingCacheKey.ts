/**
 * Cache identity of the airing-schedule query used by episode alerts. Shared with the home screen
 * widget, which only reads what the alerts sync already cached (it never fetches on its own).
 */
export const AIRING_ALERTS_NAMESPACE = 'ANILIST_AIRING_ALERTS';

/** Deduped, sorted, capped to one AniList page. */
export function airingQueryIds(malIds: number[]): number[] {
  return [...new Set(malIds)].sort((a, b) => a - b).slice(0, 50);
}

export function airingAlertsCacheKey(malIds: number[]): string {
  return airingQueryIds(malIds).join(',');
}
