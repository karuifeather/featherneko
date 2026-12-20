/**
 * Pure planning logic for "New episode alerts". No React / native imports so it is unit-testable.
 */
import { getDisplayTitle, titleFields, type TitleLanguage } from '@/utils/displayTitle';

export const ALERT_KIND = 'episode-alert';
export const MAX_ALERTS = 40;

export type WatchlistLike = { malId: number; status?: string };

export type AiringMedia = {
  id: number;
  idMal?: number | null;
  title?: { romaji?: string | null; english?: string | null } | null;
  nextAiringEpisode?: { airingAt: number; episode: number } | null;
};

export type DesiredAlert = {
  key: string;
  title: string;
  titleEnglish?: string;
  titleRomaji?: string;
  episode: number;
  airingAt: number;
};

/** `airingAt` is the trigger time baked into the notification (absent on legacy alerts). */
export type ScheduledAlert = { notificationId: string; key: string; airingAt?: number };

/** MAL ids of watchlist entries being watched or planned (completed/dropped are excluded). */
export function selectAlertMalIds(items: WatchlistLike[] | undefined | null): number[] {
  const ids = new Set<number>();
  for (const i of items ?? []) {
    const s = i.status ?? 'plan';
    if ((s === 'watching' || s === 'plan') && Number.isFinite(i.malId)) ids.add(i.malId);
  }
  return [...ids].sort((a, b) => a - b);
}

export function alertKey(mediaId: number, episode: number): string {
  return `${mediaId}:${episode}`;
}

/** Future episodes only, one per show, soonest first, capped. */
export function buildDesiredAlerts(
  media: AiringMedia[],
  allowedMalIds: number[],
  nowUnix: number,
  max: number = MAX_ALERTS,
  pref: TitleLanguage = 'english'
): DesiredAlert[] {
  const allowed = new Set(allowedMalIds);
  const seen = new Set<string>();
  const out: DesiredAlert[] = [];
  for (const m of media) {
    const n = m.nextAiringEpisode;
    if (!n || !m.idMal || !allowed.has(m.idMal)) continue;
    if (!(n.airingAt > nowUnix)) continue;
    const key = alertKey(m.id, n.episode);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      title: getDisplayTitle(m.title, pref, 'New episode'),
      episode: n.episode,
      airingAt: n.airingAt,
    });
  }
  return out.sort((a, b) => a.airingAt - b.airingAt).slice(0, max);
}

/**
 * Diff desired vs. already-scheduled. A scheduled alert is kept only if its key is still wanted
 * and its trigger time matches; shifted times, legacy alerts without a time, stale keys and
 * duplicates are cancelled (and the wanted ones rescheduled).
 */
export function planAlertSync(
  desired: DesiredAlert[],
  scheduled: ScheduledAlert[]
): { toSchedule: DesiredAlert[]; toCancel: string[] } {
  const want = new Map(desired.map((d) => [d.key, d.airingAt]));
  const have = new Set<string>();
  const toCancel: string[] = [];
  for (const s of scheduled) {
    const at = want.get(s.key);
    if (at !== undefined && s.airingAt === at && !have.has(s.key)) have.add(s.key);
    else toCancel.push(s.notificationId);
  }
  return { toSchedule: desired.filter((d) => !have.has(d.key)), toCancel };
}

export type FreshEpisode = {
  malId: number;
  anilistId: number;
  title: string;
  titleEnglish?: string;
  titleRomaji?: string;
  episode: number;
  airingAt: number;
};

/**
 * Detects episodes that have aired since we last looked. `nextAiringEpisode.episode - 1` is the
 * latest aired episode. A show seen for the first time only records a baseline (no notification),
 * so adding something to the watchlist doesn't spam the inbox. One entry per show (the latest).
 */
export function detectNewEpisodes(
  media: AiringMedia[],
  allowedMalIds: number[],
  lastAired: Record<string, number>
): { baseline: Record<string, number>; fresh: FreshEpisode[] } {
  const allowed = new Set(allowedMalIds);
  const baseline: Record<string, number> = {};
  const fresh: FreshEpisode[] = [];
  for (const m of media) {
    const n = m.nextAiringEpisode;
    if (!n || !m.idMal || !allowed.has(m.idMal)) continue;
    const latest = n.episode - 1;
    if (latest < 1) continue;
    const key = String(m.idMal);
    const prev = lastAired[key];
    if (prev === undefined) {
      baseline[key] = latest;
    } else if (latest > prev) {
      baseline[key] = latest;
      fresh.push({
        malId: m.idMal,
        anilistId: m.id,
        ...titleFields(m.title, 'New episode'),
        episode: latest,
        airingAt: n.airingAt,
      });
    }
  }
  return { baseline, fresh };
}

export type AlertDeps = {
  fetchMedia: (malIds: number[]) => Promise<AiringMedia[]>;
  /** Called with fetched media (even when alerts are disabled) so the in-app inbox can update. */
  onMedia?: (media: AiringMedia[], malIds: number[]) => void;
  listScheduled: () => Promise<ScheduledAlert[]>;
  schedule: (a: DesiredAlert) => Promise<unknown>;
  cancel: (notificationId: string) => Promise<void>;
  now?: () => number;
  /** Language for the baked-in text of OS-scheduled alerts. */
  titleLanguage?: TitleLanguage;
};

/** Reconcile scheduled alerts with the desired set. enabled=false cancels everything. */
export async function syncEpisodeAlerts(
  enabled: boolean,
  watchlist: WatchlistLike[] | undefined | null,
  deps: AlertDeps
): Promise<{ scheduled: number; cancelled: number }> {
  const existing = await deps.listScheduled();
  let desired: DesiredAlert[] = [];
  if (enabled || deps.onMedia) {
    const ids = selectAlertMalIds(watchlist);
    if (ids.length) {
      const media = await deps.fetchMedia(ids);
      try {
        deps.onMedia?.(media, ids);
      } catch {
        // inbox updates must never break scheduling
      }
      if (enabled) desired = buildDesiredAlerts(media, ids, (deps.now?.() ?? Date.now()) / 1000, undefined, deps.titleLanguage);
    }
  }
  const { toSchedule, toCancel } = planAlertSync(desired, existing);
  await Promise.all(toCancel.map((id) => deps.cancel(id)));
  for (const d of toSchedule) await deps.schedule(d);
  return { scheduled: toSchedule.length, cancelled: toCancel.length };
}
