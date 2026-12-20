/**
 * Share links for titles. The app route id is the MAL id, so deep links always carry it:
 *   featherneko://anime/details/<malId>  (canonical; matches app/(root)/anime/details/[id])
 *   featherneko://anime/<malId>          (short alias; rewritten by app/+native-intent.tsx)
 * The https fallback (for people without the app) prefers AniList, whose ids differ from MAL's.
 */

export const APP_SCHEME = 'featherneko';

const validId = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0;

export function animeDeepLink(malId: number): string {
  return `${APP_SCHEME}://anime/details/${malId}`;
}

/** AniList page when the AniList id is known, else the MAL page. Null when neither id is usable. */
export function animeWebLink(ids: { malId?: number | null; anilistId?: number | null }): string | null {
  if (validId(ids.anilistId)) return `https://anilist.co/anime/${ids.anilistId}`;
  if (validId(ids.malId)) return `https://myanimelist.net/anime/${ids.malId}`;
  return null;
}

/** For React Native's Share.share. Links live in `message` only: Android ignores `url`, and
 * setting it on iOS as well shows the link twice in some share targets. */
export interface ShareContent {
  title: string;
  message: string;
}

export function buildAnimeShare(input: {
  title: string;
  malId: number;
  anilistId?: number | null;
  /** Adds "Episode N of" in front of the title. */
  episodeNumber?: number | null;
}): ShareContent {
  const web = animeWebLink(input);
  const heading = validId(input.episodeNumber)
    ? `Episode ${input.episodeNumber} of ${input.title}`
    : input.title;
  const lines = [heading];
  if (web) lines.push(web);
  lines.push(`Open in FeatherNeko: ${animeDeepLink(input.malId)}`);
  return { title: heading, message: lines.join('\n') };
}

/**
 * MAL id from a FeatherNeko anime link (canonical or short form), given as a full URL
 * (featherneko://anime/123) or a path (/anime/details/123). Null for anything else.
 */
export function parseAnimeLink(input: string): number | null {
  const m = /^\/?anime\/(?:details\/)?(\d+)\/?$/.exec(stripToPath(input));
  if (!m) return null;
  const id = Number(m[1]);
  return validId(id) ? id : null;
}

/**
 * Rewrites the short alias (anime/<id>) to the details route. Everything else (oauth callbacks
 * with their query, vault, anime/top, ...) is returned untouched.
 */
export function rewriteIncomingPath(path: string): string {
  const m = /^\/?anime\/(\d+)\/?$/.exec(stripToPath(path));
  if (!m) return path;
  const id = Number(m[1]);
  return validId(id) ? `/anime/details/${id}` : path;
}

/** Drops scheme (custom schemes put the first segment in the host), query and hash. */
function stripToPath(input: string): string {
  let s = input.trim();
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(s);
  if (scheme) {
    s = s.slice(scheme[0].length);
    // http(s) links carry a real host; drop it so only the path is matched.
    if (/^https?:\/\//i.test(scheme[0])) s = s.replace(/^[^/?#]*/, '');
  }
  return s.replace(/[?#].*$/, '');
}
