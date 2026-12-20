import { anilistGraphql } from '@/cache/anilistGraphql';
import { cachedQuery } from '@/cache/query';
import { Platform } from 'react-native';
import {
  areRemindersAvailable,
  cancelEpisodeReminder,
  hasReminderPermission,
  listScheduledAlerts,
  requestReminderPermission,
  scheduleEpisodeAlert,
} from '@/utils/reminders';
import {
  detectNewEpisodes,
  syncEpisodeAlerts,
  type AiringMedia,
  type WatchlistLike,
} from '@/utils/episodeAlerts';
import type { AlertStyle } from '@/utils/reminders';
import type { InboxItem } from '@/state/notificationsSlice';
import type { TitleLanguage } from '@/utils/displayTitle';
import { AIRING_ALERTS_NAMESPACE, airingAlertsCacheKey, airingQueryIds } from '@/utils/airingCacheKey';

const QUERY = `
  query ($ids: [Int]) {
    Page(page: 1, perPage: 50) {
      media(idMal_in: $ids, type: ANIME, status: RELEASING) {
        id idMal
        title { romaji english }
        nextAiringEpisode { airingAt episode }
      }
    }
  }
`;

async function fetchMedia(malIds: number[], force = false): Promise<AiringMedia[]> {
  const ids = airingQueryIds(malIds);
  const media = await cachedQuery<AiringMedia[]>(
    AIRING_ALERTS_NAMESPACE,
    airingAlertsCacheKey(malIds),
    async () => {
      const res = await anilistGraphql<{ data?: { Page?: { media?: AiringMedia[] } } }>(
        QUERY,
        { ids },
        'ANILIST_AIRING_ALERTS'
      );
      return res?.data?.Page?.media ?? [];
    },
    null,
    {
      force,
      // Reminders are scheduled from airing times: revalidate once the earliest one has passed
      // (plus grace), but never sooner than 30 min or later than the 3 h policy soft TTL.
      expiryFrom: (media, _c, nowMs) => {
        const next = (media ?? [])
          .map((m) => m.nextAiringEpisode?.airingAt)
          .filter((t): t is number => typeof t === 'number')
          .map((t) => t * 1000 + 10 * 60 * 1000)
          .filter((t) => t > nowMs)
          .sort((a, b) => a - b)[0];
        return next ? { softExpiresAt: Math.min(Math.max(next, nowMs + 30 * 60 * 1000), nowMs + 3 * 60 * 60 * 1000) } : undefined;
      },
    }
  );
  return media ?? [];
}

let running: Promise<unknown> | null = null;

/** Runs a reconcile; never throws. Concurrent calls are coalesced to avoid duplicates. */
export async function runEpisodeAlertSync(
  enabled: boolean,
  watchlist: WatchlistLike[] | undefined | null,
  opts: {
    style?: AlertStyle;
    titleLanguage?: TitleLanguage;
    /**
     * Headless background run: always refetch airing times (a stale-while-revalidate hit could
     * finish after the task is suspended) and never prompt for notification permission.
     */
    background?: boolean;
    /** In-app inbox: previous per-show high-water marks + sink for newly aired episodes. */
    inbox?: {
      lastAired: Record<string, number>;
      coverFor: (malId: number) => string | undefined;
      record: (p: { baseline: Record<string, number>; fresh: InboxItem[] }) => void;
    };
  } = {}
): Promise<void> {
  const style = opts.style ?? 'quiet';
  const native = Platform.OS !== 'web' && areRemindersAvailable();
  if (!native && !opts.inbox) return;
  while (running) await running.catch(() => {});
  running = (async () => {
    // Without notification permission/module we still keep the in-app inbox up to date.
    const schedulable =
      enabled && native && (await (opts.background ? hasReminderPermission() : requestReminderPermission()));
    await syncEpisodeAlerts(schedulable, watchlist, {
      fetchMedia: (ids) => fetchMedia(ids, opts.background === true),
      titleLanguage: opts.titleLanguage,
      onMedia: opts.inbox
        ? (media, ids) => {
            const { baseline, fresh } = detectNewEpisodes(media, ids, opts.inbox!.lastAired);
            if (!Object.keys(baseline).length && !fresh.length) return;
            const now = Date.now();
            opts.inbox!.record({
              baseline,
              fresh: fresh.map((f) => ({
                id: `${f.malId}:${f.episode}`,
                malId: f.malId,
                anilistId: f.anilistId,
                title: f.title,
                titleEnglish: f.titleEnglish,
                titleRomaji: f.titleRomaji,
                coverImage: opts.inbox!.coverFor(f.malId),
                episode: f.episode,
                airingAt: f.airingAt,
                createdAt: now,
                read: false,
              })),
            });
          }
        : undefined,
      // Alerts scheduled in another style are reported under a stale key so they get replaced.
      listScheduled: async () =>
        (await listScheduledAlerts()).map((s) => ({
          notificationId: s.notificationId,
          key: s.style === style ? s.key : `stale:${s.key}`,
          airingAt: s.airingAt,
        })),
      schedule: (a) => scheduleEpisodeAlert({ ...a, style }),
      cancel: cancelEpisodeReminder,
    });
  })().catch(() => {});
  try {
    await running;
  } finally {
    running = null;
  }
}
