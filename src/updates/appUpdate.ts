/**
 * In-app updates for the sideloaded Android APK.
 *
 * Checks the latest GitHub Release, and on "Update" downloads its signed APK into the cache and
 * hands it to Android's package installer. Android still asks the user to confirm the install
 * (and, the first time, to allow installs from FeatherNeko) — a sideloaded app cannot skip that.
 * Every release is signed with the same key and has a higher versionCode, so it installs in place.
 */
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { DownloadTask, File, Paths } from 'expo-file-system';
import { getContentUriAsync } from 'expo-file-system/legacy';
import { startActivityAsync } from 'expo-intent-launcher';
import { updateFromRelease, type AvailableUpdate, type GithubRelease } from './release';

export type { AvailableUpdate } from './release';

const LATEST_RELEASE_URL =
  'https://api.github.com/repos/karuifeather/featherneko/releases/latest';
export const RELEASES_PAGE_URL = 'https://github.com/karuifeather/featherneko/releases';

/** Auto checks run at most this often (unauthenticated GitHub API allows 60 requests/hour/IP). */
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15_000;
const APK_MIME = 'application/vnd.android.package-archive';
const FLAG_GRANT_READ_URI_PERMISSION = 1;
const APK_PREFIX = 'featherneko-update-';

const KEY_LAST_CHECK = 'appUpdate:lastCheckAt';
const KEY_SKIPPED = 'appUpdate:skippedVersion';
const KEY_AUTO = 'appUpdate:autoCheck';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'error';

export interface UpdateState {
  status: UpdateStatus;
  update: AvailableUpdate | null;
  /** 0..1 while downloading. */
  progress: number;
  error: string | null;
  /** Whether the update modal should be showing. */
  promptOpen: boolean;
  autoCheck: boolean;
}

let state: UpdateState = {
  status: 'idle',
  update: null,
  progress: 0,
  error: null,
  promptOpen: false,
  autoCheck: true,
};
const listeners = new Set<() => void>();
let downloadedFile: File | null = null;
let checking: Promise<void> | null = null;

function setState(patch: Partial<UpdateState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getUpdateState(): UpdateState {
  return state;
}

export function useAppUpdate(): UpdateState {
  return useSyncExternalStore(subscribe, getUpdateState, getUpdateState);
}

/** In-app install only works in the Android APK. */
export function isInAppUpdateSupported(): boolean {
  return Platform.OS === 'android';
}

export function installedVersion(): string | null {
  return Constants.expoConfig?.version ?? null;
}

async function fetchLatestRelease(): Promise<GithubRelease> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(LATEST_RELEASE_URL, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });
    if (res.status === 404) return {}; // no releases yet
    if (res.status === 403 || res.status === 429) {
      throw new Error('GitHub is rate limiting update checks. Try again later.');
    }
    if (!res.ok) throw new Error(`Update check failed (HTTP ${res.status}).`);
    return (await res.json()) as GithubRelease;
  } finally {
    clearTimeout(timer);
  }
}

function errorMessage(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === 'AbortError') return 'Update check timed out.';
    return e.message;
  }
  return String(e);
}

/**
 * Check GitHub for a newer release.
 * - `manual: false` (app open/resume): throttled, silent on errors, respects "Skip this version"
 *   and the auto-check setting.
 * - `manual: true` (Settings): always checks, reports errors, and opens the prompt if found.
 */
export function checkForUpdate({ manual = false }: { manual?: boolean } = {}): Promise<void> {
  if (!isInAppUpdateSupported()) return Promise.resolve();
  if (state.status === 'downloading' || state.status === 'ready') return Promise.resolve();
  if (checking) return checking;
  checking = (async () => {
    try {
      if (!manual) {
        if (__DEV__ || !state.autoCheck) return;
        const last = Number((await AsyncStorage.getItem(KEY_LAST_CHECK)) ?? 0);
        if (Date.now() - last < CHECK_INTERVAL_MS) return;
      }
      setState({ status: 'checking', error: null });
      const release = await fetchLatestRelease();
      await AsyncStorage.setItem(KEY_LAST_CHECK, String(Date.now())).catch(() => {});
      const update = updateFromRelease(release, installedVersion());
      if (!update) {
        setState({ status: 'up-to-date', update: null });
        return;
      }
      const skipped = manual ? null : await AsyncStorage.getItem(KEY_SKIPPED);
      setState({
        status: 'available',
        update,
        promptOpen: skipped !== update.version,
      });
    } catch (e) {
      setState({ status: manual ? 'error' : 'idle', error: manual ? errorMessage(e) : null });
    } finally {
      checking = null;
    }
  })();
  return checking;
}

/** Hide the prompt for now; it comes back on the next check after the throttle window. */
export function dismissUpdatePrompt() {
  if (state.status === 'downloading') return;
  setState({ promptOpen: false });
}

/** Don't auto-prompt for this version again (a manual check still shows it). */
export async function skipUpdateVersion() {
  const v = state.update?.version;
  setState({ promptOpen: false });
  if (v) await AsyncStorage.setItem(KEY_SKIPPED, v).catch(() => {});
}

export function openUpdatePrompt() {
  if (state.update) setState({ promptOpen: true });
}

async function launchInstaller(file: File) {
  const contentUri = await getContentUriAsync(file.uri);
  // Resolves when the installer closes. On success Android replaces this process, so this only
  // returns when the user backed out — keep the APK so "Install" can be tapped again.
  await startActivityAsync('android.intent.action.VIEW', {
    data: contentUri,
    type: APK_MIME,
    flags: FLAG_GRANT_READ_URI_PERMISSION,
  });
}

/** Download the APK (with progress) and open Android's installer. */
export async function downloadAndInstallUpdate(): Promise<void> {
  const update = state.update;
  if (!update || !isInAppUpdateSupported() || state.status === 'downloading') return;
  try {
    const target = new File(Paths.cache, `${APK_PREFIX}${update.version}.apk`);
    const reusable =
      downloadedFile?.uri === target.uri &&
      target.exists &&
      (!update.apkSize || target.size === update.apkSize);
    if (!reusable) {
      if (target.exists) target.delete();
      setState({ status: 'downloading', progress: 0, error: null, promptOpen: true });
      const task = new DownloadTask(update.apkUrl, target, {
        onProgress: ({ bytesWritten, totalBytes }) => {
          const total = totalBytes > 0 ? totalBytes : update.apkSize;
          if (total > 0) setState({ progress: Math.min(1, bytesWritten / total) });
        },
      });
      const file = await task.downloadAsync();
      if (!file || !file.exists) throw new Error('Download did not finish.');
      if (update.apkSize && file.size !== update.apkSize) {
        file.delete();
        throw new Error('Downloaded update is incomplete. Please try again.');
      }
      downloadedFile = file;
    }
    setState({ status: 'ready', progress: 1 });
    await launchInstaller(downloadedFile ?? target);
  } catch (e) {
    setState({ status: 'available', progress: 0, error: errorMessage(e), promptOpen: true });
  }
}

/** Delete update APKs left in the cache (after the update installed or was abandoned). */
function cleanupDownloadedApks() {
  try {
    for (const entry of Paths.cache.list()) {
      if (entry instanceof File && entry.name.startsWith(APK_PREFIX) && entry.name.endsWith('.apk')) {
        entry.delete();
      }
    }
  } catch {
    // best effort
  }
}

export async function setAutoCheckUpdates(enabled: boolean) {
  setState({ autoCheck: enabled });
  await AsyncStorage.setItem(KEY_AUTO, enabled ? '1' : '0').catch(() => {});
}

let initialized = false;
/** Call once at app start: loads settings, clears stale APKs, then runs a throttled check. */
export async function initAppUpdates(): Promise<void> {
  if (initialized || !isInAppUpdateSupported()) return;
  initialized = true;
  const auto = await AsyncStorage.getItem(KEY_AUTO).catch(() => null);
  setState({ autoCheck: auto !== '0' });
  cleanupDownloadedApks();
  await checkForUpdate();
}

/** Test-only reset. */
export function __resetAppUpdateForTests() {
  state = {
    status: 'idle',
    update: null,
    progress: 0,
    error: null,
    promptOpen: false,
    autoCheck: true,
  };
  downloadedFile = null;
  checking = null;
  initialized = false;
  listeners.clear();
}
