/**
 * Thin adapter over expo-notifications. The module is required dynamically so the app still
 * runs (and no-ops with a clear message) on builds that do not include the native module.
 */
export const REMINDERS_UNAVAILABLE_MESSAGE = 'Notifications are not supported on this device.';

type NotificationsModule = {
  requestPermissionsAsync: () => Promise<{ granted?: boolean; status?: string }>;
  getPermissionsAsync?: () => Promise<{ granted?: boolean; status?: string }>;
  scheduleNotificationAsync: (req: unknown) => Promise<string>;
  cancelScheduledNotificationAsync: (id: string) => Promise<void>;
  getAllScheduledNotificationsAsync?: () => Promise<
    { identifier: string; content?: { data?: Record<string, unknown> } }[]
  >;
};

let configured = false;
const ALARM_CHANNEL = 'episode-alarms';

export type AlertStyle = 'quiet' | 'alarm';

function deliveryFor(style: AlertStyle | undefined) {
  return style === 'alarm'
    ? { channelId: ALARM_CHANNEL, sound: true as const, priority: 'max' as const }
    : { channelId: 'episodes', sound: false as const };
}

function loadModule(): NotificationsModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-notifications');
    if (mod && typeof mod.scheduleNotificationAsync === 'function') {
      if (!configured) {
        configured = true;
        try {
          mod.setNotificationHandler?.({
            handleNotification: async (n: { request?: { content?: { data?: Record<string, unknown> } } }) => ({
              shouldShowBanner: true,
              shouldShowList: true,
              shouldPlaySound: n?.request?.content?.data?.style === 'alarm',
              shouldSetBadge: false,
            }),
          });
          void mod.setNotificationChannelAsync?.('episodes', {
            name: 'Episode reminders',
            importance: mod.AndroidImportance?.DEFAULT ?? 3,
          });
          // Android channel importance/sound can't be changed after creation, so alarm-style
          // delivery lives on its own channel.
          void mod.setNotificationChannelAsync?.(ALARM_CHANNEL, {
            name: 'Episode alarms',
            description: 'Loud alerts (sound + vibration) when an episode airs',
            importance: mod.AndroidImportance?.MAX ?? 5,
            sound: 'default',
            enableVibrate: true,
            vibrationPattern: [0, 600, 300, 600, 300, 900],
            lockscreenVisibility: mod.AndroidNotificationVisibility?.PUBLIC ?? 1,
            audioAttributes: { usage: mod.AndroidAudioUsage?.ALARM ?? 4 },
          });
        } catch {
          // best effort
        }
      }
      return mod as NotificationsModule;
    }
  } catch {
    // module not installed in this build
  }
  return null;
}

export function areRemindersAvailable(): boolean {
  return loadModule() !== null;
}

export function isGranted(res: { granted?: boolean; status?: string } | null | undefined): boolean {
  return !!(res && (res.granted || res.status === 'granted'));
}

export async function requestReminderPermission(): Promise<boolean> {
  const mod = loadModule();
  if (!mod) return false;
  try {
    const cur = await mod.getPermissionsAsync?.();
    if (cur && isGranted(cur)) return true;
    return isGranted(await mod.requestPermissionsAsync());
  } catch {
    return false;
  }
}

/** Permission check that never prompts (safe from a headless background task). */
export async function hasReminderPermission(): Promise<boolean> {
  const mod = loadModule();
  if (!mod?.getPermissionsAsync) return false;
  try {
    return isGranted(await mod.getPermissionsAsync());
  } catch {
    return false;
  }
}

export type ScheduleResult =
  | { ok: true; notificationId: string }
  | { ok: false; reason: 'unavailable' | 'denied' | 'past' | 'error' };

export async function scheduleEpisodeReminder(opts: {
  title: string;
  episode: number;
  airingAtUnix: number;
  style?: AlertStyle;
}): Promise<ScheduleResult> {
  const mod = loadModule();
  if (!mod) return { ok: false, reason: 'unavailable' };
  if (opts.airingAtUnix * 1000 <= Date.now()) return { ok: false, reason: 'past' };
  if (!(await requestReminderPermission())) return { ok: false, reason: 'denied' };
  try {
    const notificationId = await mod.scheduleNotificationAsync({
      content: {
        title: opts.title,
        body: `Episode ${opts.episode} is airing now`,
        data: { style: opts.style ?? 'quiet' },
        sound: deliveryFor(opts.style).sound,
        priority: deliveryFor(opts.style).priority,
      },
      trigger: { type: 'date', date: new Date(opts.airingAtUnix * 1000), channelId: deliveryFor(opts.style).channelId },
    });
    return { ok: true, notificationId };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

export async function cancelEpisodeReminder(notificationId?: string): Promise<void> {
  if (!notificationId) return;
  const mod = loadModule();
  if (!mod) return;
  try {
    await mod.cancelScheduledNotificationAsync(notificationId);
  } catch {
    // ignore
  }
}

const ALERT_KIND = 'episode-alert';

/** Currently scheduled "new episode alert" notifications (calendar reminders are excluded). */
export async function listScheduledAlerts(): Promise<
  { notificationId: string; key: string; style: AlertStyle; airingAt?: number }[]
> {
  const mod = loadModule();
  if (!mod?.getAllScheduledNotificationsAsync) return [];
  try {
    const all = await mod.getAllScheduledNotificationsAsync();
    return all
      .filter((n) => n.content?.data?.kind === ALERT_KIND)
      .map((n) => {
        const at = Number(n.content?.data?.airingAt);
        return {
          notificationId: n.identifier,
          key: String(n.content?.data?.key ?? ''),
          style: (n.content?.data?.style === 'alarm' ? 'alarm' : 'quiet') as AlertStyle,
          airingAt: Number.isFinite(at) ? at : undefined,
        };
      });
  } catch {
    return [];
  }
}

export async function scheduleEpisodeAlert(a: {
  key: string;
  title: string;
  episode: number;
  airingAt: number;
  style?: AlertStyle;
}): Promise<void> {
  const mod = loadModule();
  if (!mod || a.airingAt * 1000 <= Date.now()) return;
  try {
    await mod.scheduleNotificationAsync({
      content: {
        title: a.title,
        body: `Episode ${a.episode} is airing now`,
        data: { kind: ALERT_KIND, key: a.key, style: a.style ?? 'quiet', airingAt: a.airingAt },
        sound: deliveryFor(a.style).sound,
        priority: deliveryFor(a.style).priority,
      },
      trigger: { type: 'date', date: new Date(a.airingAt * 1000), channelId: deliveryFor(a.style).channelId },
    });
  } catch {
    // best effort
  }
}
