/**
 * Pure: turns app state into the JSON snapshot the Android home screen widget renders. No React /
 * native imports so it is unit-testable. The widget never hits the network; it only shows this.
 */
import type { WatchlistItem } from '@/state/watchlistSlice';
import type { ContinueWatchingEntry } from '@/state/continueWatchingSlice';
import type { VaultState } from '@/state/vaultSlice';
import { isSampledContinueEntry } from '@/state/episodeProgressSlice';
import { sanitizeContinueEntries } from '@/utils/animeUi';
import { selectAlertMalIds, type AiringMedia } from '@/utils/episodeAlerts';
import { getDisplayTitle, type TitleLanguage } from '@/utils/displayTitle';

export const WIDGET_SNAPSHOT_VERSION = 1;
/**
 * More than the 3 rows the widget shows: it drops episodes that already aired at render time
 * (the snapshot can be hours old) and fills from the spares.
 */
export const WIDGET_UP_NEXT_MAX = 8;

export type WidgetUpNextItem = {
  malId: number;
  title: string;
  episode: number;
  /** Unix seconds. Local time and countdown are formatted by the widget when it renders. */
  airingAt: number;
  url: string;
};

export type WidgetContinueItem = {
  malId: number;
  title: string;
  episode: number;
  url: string;
};

export type WidgetSnapshot = {
  v: number;
  /** Unix ms. */
  generatedAt: number;
  upNext: WidgetUpNextItem[];
  continueWatching: WidgetContinueItem | null;
};

export type WidgetSnapshotInput = {
  watchlist?: WatchlistItem[] | null;
  continueEntries?: ContinueWatchingEntry[] | null;
  durationByKey?: Record<string, number>;
  /** Cached airing schedule (ANILIST_AIRING_ALERTS); null/undefined when nothing is cached yet. */
  airingMedia?: AiringMedia[] | null;
  vault?: Pick<VaultState, 'watchlist' | 'history' | 'dismissed'> | null;
  titleLanguage?: TitleLanguage;
  /** Unix ms. */
  now: number;
};

export function animeDeepLink(malId: number): string {
  return `featherneko://anime/details/${malId}`;
}

/** AniList ids known to the vault. Vault titles must never surface outside it. */
function vaultAnilistIds(vault: WidgetSnapshotInput['vault']): Set<number> {
  const ids = new Set<number>();
  for (const w of vault?.watchlist ?? []) ids.add(w.anilistId);
  for (const h of vault?.history ?? []) ids.add(h.anilistId);
  for (const d of vault?.dismissed ?? []) ids.add(d);
  return ids;
}

/** MAL ids whose airing schedule the widget may show (also the alerts cache key input). */
export function widgetAiringMalIds(watchlist: WatchlistItem[] | null | undefined): number[] {
  return selectAlertMalIds((watchlist ?? []).filter((i) => !i.hidden));
}

export function buildWidgetSnapshot(input: WidgetSnapshotInput): WidgetSnapshot {
  const pref = input.titleLanguage ?? 'english';
  const nowUnix = input.now / 1000;
  const vaultIds = vaultAnilistIds(input.vault);
  const watchlist = (input.watchlist ?? []).filter(
    (i) => !!i && !(i.anilistId != null && vaultIds.has(i.anilistId))
  );
  const hiddenMalIds = new Set(watchlist.filter((i) => i.hidden).map((i) => i.malId));
  // Vault ids on main-slice items are excluded entirely (by MAL id too).
  const vaultMalIds = new Set(
    (input.watchlist ?? [])
      .filter((i) => !!i && i.anilistId != null && vaultIds.has(i.anilistId))
      .map((i) => i.malId)
  );
  const byMalId = new Map(watchlist.map((i) => [i.malId, i]));

  const allowed = new Set(widgetAiringMalIds(watchlist));
  const seen = new Set<number>();
  const upNext: WidgetUpNextItem[] = [];
  for (const m of input.airingMedia ?? []) {
    const n = m?.nextAiringEpisode;
    const malId = m?.idMal;
    if (!n || !malId || !allowed.has(malId) || seen.has(malId)) continue;
    if (vaultIds.has(m.id) || vaultMalIds.has(malId)) continue;
    if (!(n.airingAt > nowUnix)) continue;
    seen.add(malId);
    const item = byMalId.get(malId);
    upNext.push({
      malId,
      // Prefer the stored entry's titles (what the rest of the app shows), then AniList's.
      title: getDisplayTitle(item, pref, getDisplayTitle(m.title, pref, 'Untitled')),
      episode: n.episode,
      airingAt: n.airingAt,
      url: animeDeepLink(malId),
    });
  }
  upNext.sort((a, b) => a.airingAt - b.airingAt || a.malId - b.malId);

  // Same rules as the Home "Continue watching" row, most recent first.
  const entry = sanitizeContinueEntries<ContinueWatchingEntry>(input.continueEntries)
    .filter(
      (e) =>
        !hiddenMalIds.has(e.malId) &&
        !vaultMalIds.has(e.malId) &&
        !(e.anilistId != null && vaultIds.has(e.anilistId)) &&
        !isSampledContinueEntry(e, input.durationByKey)
    )
    .sort((a, b) => (b.lastWatchedAt ?? 0) - (a.lastWatchedAt ?? 0))[0];

  return {
    v: WIDGET_SNAPSHOT_VERSION,
    generatedAt: input.now,
    upNext: upNext.slice(0, WIDGET_UP_NEXT_MAX),
    continueWatching: entry
      ? {
          malId: entry.malId,
          title: getDisplayTitle(entry, pref, entry.title),
          episode: entry.episodeNumber,
          url: animeDeepLink(entry.malId),
        }
      : null,
  };
}
