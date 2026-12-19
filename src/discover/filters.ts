import { MATURE_GENRE, type Candidate, type DiscoverCard } from './types';

export const SKIP_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

export interface FilterContext {
  /** Mature (Ecchi) content allowed. */
  mature: boolean;
  /** In the watchlist (any status, hidden or not) or watch history. */
  owned: ReadonlySet<number>;
  /** Started anything of this series: watchlist ∪ history ∪ continue-watching. */
  started: ReadonlySet<number>;
  nope: ReadonlySet<number>;
  seen: ReadonlySet<number>;
  skippedAt: Readonly<Record<string, number>>;
  now: number;
  /** Relaxed mode ignores the seen/skip lists (used only when the feed would otherwise run dry). */
  relaxSeen?: boolean;
}

export function isMature(card: Pick<DiscoverCard, 'genres'>): boolean {
  return (card.genres ?? []).includes(MATURE_GENRE);
}

const RECAP_TITLE =
  /\b(recaps?|compilation|soushuuhen|soushuhen|sōshūhen|digest(?: edition)?|re-?edited)\b|総集編|総集篇/i;
const RECAP_DESC =
  /\b(recap(?:s|ping)?|compilation (?:film|movie|of)|(?:re-?)?(?:edit|cut)s? (?:together )?(?:footage|scenes)|re-?tell(?:s|ing)\b[^.]{0,60}\b(?:series|season|story)|summari[sz](?:es|ing)\b[^.]{0,60}\b(?:series|season|episodes|events)|condenses?|abridged|digest of|highlights? (?:of|from) the)\b/i;

/**
 * Recap / compilation films are not a real first watch. AniList relation types don't flag
 * them, so match the title everywhere and the description only for movie-like formats.
 */
export function isRecap(card: Pick<DiscoverCard, 'title' | 'description' | 'format'>): boolean {
  if (RECAP_TITLE.test(card.title ?? '')) return true;
  const movieLike = card.format == null || ['MOVIE', 'SPECIAL', 'OVA', 'ONA'].includes(card.format);
  return movieLike && RECAP_DESC.test(card.description ?? '');
}

/** Why a card is not eligible, or null when it is. */
export function rejectReason(card: DiscoverCard, ctx: FilterContext): string | null {
  if (!card || card.malId == null || !Number.isFinite(card.malId)) return 'no-mal-id';
  if (!ctx.mature && isMature(card)) return 'mature';
  if (isRecap(card)) return 'recap';
  if (ctx.owned.has(card.malId)) return 'owned';
  if (ctx.nope.has(card.malId)) return 'nope';
  if (!ctx.relaxSeen) {
    if (ctx.seen.has(card.malId)) return 'seen';
    const sk = ctx.skippedAt[String(card.malId)];
    if (sk != null && ctx.now - sk < SKIP_COOLDOWN_MS) return 'skipped';
  }
  if (card.prequelMalIds.length > 0 && !card.prequelMalIds.some((p) => ctx.started.has(p))) {
    return 'unstarted-sequel';
  }
  return null;
}

/** Filter and dedupe by malId (first occurrence wins; callers pass best-first). */
export function filterCandidates(cands: readonly Candidate[], ctx: FilterContext): Candidate[] {
  const out: Candidate[] = [];
  const dup = new Set<number>();
  for (const c of cands) {
    if (dup.has(c.card.malId)) continue;
    if (rejectReason(c.card, ctx)) continue;
    dup.add(c.card.malId);
    out.push(c);
  }
  return out;
}

/** Library state that marks a show as already started or owned (see useImplicitTaste). */
export interface LibrarySources {
  watchlist: ReadonlyArray<{ malId: number }>;
  /** watchHistory.byAnime: keyed by malId as a string. */
  history: Readonly<Record<string, unknown>>;
  continueWatching: ReadonlyArray<{ malId: number }>;
}

/**
 * Every show the user has put in the watchlist (any status, hidden or not), has watch history
 * for, or has in continue-watching. Discover must never recommend these back.
 */
export function libraryMalIds(src: LibrarySources): Set<number> {
  const ids = new Set<number>();
  for (const it of src.watchlist) ids.add(it.malId);
  for (const k of Object.keys(src.history)) ids.add(Number(k));
  for (const e of src.continueWatching) ids.add(e.malId);
  return ids;
}

/** Drop items whose card is in the library set. Order preserved; input not mutated. */
export function excludeLibraryShows<T extends { card: Pick<DiscoverCard, 'malId'> }>(
  items: readonly T[],
  library: ReadonlySet<number>
): T[] {
  return items.filter((it) => !library.has(it.card.malId));
}
