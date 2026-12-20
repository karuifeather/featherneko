/**
 * Reads what the episode-alert reconcile needs straight from redux-persist's root blob, so a
 * headless background task can run without booting the store. Pure: no native imports.
 *
 * redux-persist stores `persist:root` as JSON whose values are themselves JSON strings, one per
 * top-level slice (e.g. `{"settings":"{\"newEpisodeAlerts\":true}","watchlist":"{...}"}`).
 */
import { normalizeTitleLanguage, type TitleLanguage } from '@/utils/displayTitle';
import type { AlertStyle } from '@/utils/reminders';
import type { WatchlistLike } from '@/utils/episodeAlerts';

export const ROOT_PERSIST_KEY = 'persist:root';

export type PersistedAlertState = {
  enabled: boolean;
  style: AlertStyle;
  titleLanguage: TitleLanguage;
  watchlist: WatchlistLike[];
};

function parseObject(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw !== 'string') return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Never throws; anything unreadable yields alerts disabled. */
export function parsePersistedAlertState(raw: string | null | undefined): PersistedAlertState {
  const root = parseObject(raw);
  const settings = parseObject(root?.settings) ?? {};
  const watchlistState = parseObject(root?.watchlist) ?? {};
  const items = Array.isArray(watchlistState.items) ? watchlistState.items : [];
  const watchlist: WatchlistLike[] = [];
  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    const x = it as { malId?: unknown; status?: unknown; hidden?: unknown };
    // Hidden (private) titles never produce alerts, matching the in-app sync.
    if (x.hidden === true) continue;
    if (typeof x.malId !== 'number' || !Number.isFinite(x.malId)) continue;
    watchlist.push({ malId: x.malId, status: typeof x.status === 'string' ? x.status : undefined });
  }
  return {
    enabled: settings.newEpisodeAlerts === true,
    style: settings.alarmStyleAlerts === true ? 'alarm' : 'quiet',
    titleLanguage: normalizeTitleLanguage(settings.titleLanguage),
    watchlist,
  };
}
