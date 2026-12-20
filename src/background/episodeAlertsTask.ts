/**
 * Periodic background refresh of "new episode alerts". Alerts are one-shot date notifications
 * baked from airing times, so without this a shifted time or a newly announced episode is only
 * picked up the next time the app is opened.
 *
 * The task is defined at module scope and this file is imported from the app entry (index.js),
 * so it is registered when the OS starts the JS runtime headlessly to run it. Native modules are
 * required dynamically, like utils/reminders.ts, so builds without them just skip the feature.
 */
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { runEpisodeAlertSync } from '@/utils/episodeAlertsSync';
import { parsePersistedAlertState, ROOT_PERSIST_KEY } from '@/background/persistedAlertState';

export const EPISODE_ALERTS_TASK = 'episode-alerts-refresh';
/** Inexact minimum; the OS decides the actual cadence (WorkManager / BGTaskScheduler). */
export const EPISODE_ALERTS_INTERVAL_MINUTES = 6 * 60;

type TaskManagerModule = {
  defineTask: (name: string, executor: () => Promise<unknown>) => void;
  isTaskRegisteredAsync: (name: string) => Promise<boolean>;
};

type BackgroundTaskModule = {
  registerTaskAsync: (name: string, options?: { minimumInterval?: number }) => Promise<void>;
  unregisterTaskAsync: (name: string) => Promise<void>;
  BackgroundTaskResult?: { Success: number; Failed: number };
};

function loadTaskManager(): TaskManagerModule | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-task-manager');
    return mod && typeof mod.defineTask === 'function' ? (mod as TaskManagerModule) : null;
  } catch {
    return null;
  }
}

function loadBackgroundTask(): BackgroundTaskModule | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-background-task');
    return mod && typeof mod.registerTaskAsync === 'function' ? (mod as BackgroundTaskModule) : null;
  } catch {
    return null;
  }
}

/**
 * One background pass: reads persisted settings/watchlist (no store boot) and reconciles the
 * scheduled alerts with fresh airing times. If alerts were turned off it cancels any left over
 * and unregisters itself.
 * The in-app inbox is left to the foreground sync, which can dispatch to the store.
 */
export async function runBackgroundAlertRefresh(): Promise<boolean> {
  let raw: string | null = null;
  try {
    raw = await AsyncStorage.getItem(ROOT_PERSIST_KEY);
  } catch {
    return false;
  }
  const state = parsePersistedAlertState(raw);
  if (!state.enabled) {
    // Alerts are off: clear any leftovers (normally the foreground already did) and stop running.
    await runEpisodeAlertSync(false, [], { background: true });
    await setBackgroundAlertRefresh(false);
    return true;
  }
  await runEpisodeAlertSync(true, state.watchlist, {
    style: state.style,
    titleLanguage: state.titleLanguage,
    background: true,
  });
  return true;
}

let defined = false;
const taskManager = loadTaskManager();
if (taskManager) {
  try {
    taskManager.defineTask(EPISODE_ALERTS_TASK, async () => {
      const result = loadBackgroundTask()?.BackgroundTaskResult;
      try {
        const ok = await runBackgroundAlertRefresh();
        return ok ? (result?.Success ?? 1) : (result?.Failed ?? 2);
      } catch {
        return result?.Failed ?? 2;
      }
    });
    defined = true;
  } catch {
    // native module present but unusable in this build
  }
}

/** Registers the periodic task when alerts are on and removes it when they are off. Never throws. */
export async function setBackgroundAlertRefresh(enabled: boolean): Promise<void> {
  const bg = loadBackgroundTask();
  if (!defined || !taskManager || !bg) return;
  try {
    const registered = await taskManager.isTaskRegisteredAsync(EPISODE_ALERTS_TASK);
    if (enabled && !registered) {
      await bg.registerTaskAsync(EPISODE_ALERTS_TASK, { minimumInterval: EPISODE_ALERTS_INTERVAL_MINUTES });
    } else if (!enabled && registered) {
      await bg.unregisterTaskAsync(EPISODE_ALERTS_TASK);
    }
  } catch {
    // background execution restricted or unavailable: foreground sync still runs
  }
}
