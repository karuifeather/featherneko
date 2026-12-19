/**
 * Single source of truth for "can this episode be played yet?".
 *
 * The old rule (`!airdate || airdate <= now`) treated a MISSING airdate as aired, which is exactly
 * what upcoming shows have (placeholder episode stubs with no dates), so they were tappable.
 */

export interface ReleaseAnimeInfo {
  status?: string | null;
  /** AniList nextAiringEpisode: the next episode that has NOT aired yet. */
  nextAiringEpisode?: { episode?: number | null; airingAt?: number | null } | null;
  startDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
}

function startDateInFuture(d: ReleaseAnimeInfo['startDate'], now: number): boolean {
  if (!d?.year) return false;
  const t = new Date(d.year, (d.month ?? 1) - 1, d.day ?? 1).getTime();
  return t > now;
}

export function isAnimeUnreleased(anime: ReleaseAnimeInfo | null | undefined, now = Date.now()): boolean {
  if (!anime) return false;
  if (anime.status === 'NOT_YET_RELEASED') return true;
  // Status can lag behind; a future start date with no airing info is still unreleased.
  if (!anime.status && startDateInFuture(anime.startDate, now)) return true;
  return false;
}

export function isEpisodeReleased(
  anime: ReleaseAnimeInfo | null | undefined,
  episodeNumber: number | null | undefined,
  airdate?: string | null,
  now = Date.now()
): boolean {
  if (isAnimeUnreleased(anime, now)) return false;

  // An explicit airdate always wins.
  if (airdate) {
    const t = new Date(airdate).getTime();
    if (!Number.isNaN(t)) return t <= now;
  }

  // Currently airing: everything from the next-airing episode onwards is still to come.
  const next = anime?.nextAiringEpisode?.episode;
  if (anime?.status === 'RELEASING' && next != null && episodeNumber != null) {
    return episodeNumber < next;
  }
  return true;
}
