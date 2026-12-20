/**
 * Guarded access to react-native-google-cast. The package is required only when its native
 * module is linked (Android/iOS dev builds with the config plugin). On web, Expo Go, builds
 * without the module and Jest, everything here is a no-op, so importing this file never crashes.
 */
import { NativeModules, Platform } from 'react-native';
import type {
  Device,
  MediaStatus,
  RemoteMediaClient,
} from 'react-native-google-cast';

type GoogleCastModule = typeof import('react-native-google-cast');

let cached: GoogleCastModule | null | undefined;

export function loadGoogleCast(): GoogleCastModule | null {
  if (cached !== undefined) return cached;
  cached = null;
  if (Platform.OS === 'web') return cached;
  if (!NativeModules?.RNGCCastContext) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-google-cast') as GoogleCastModule;
    if (mod && typeof mod.useCastState === 'function') cached = mod;
  } catch {
    cached = null;
  }
  return cached;
}

/** Test hook: forget the cached module so the next load re-checks NativeModules. */
export function resetGoogleCastForTests(): void {
  cached = undefined;
}

export function isCastSupported(): boolean {
  return loadGoogleCast() != null;
}

/**
 * The library's native Cast button, or null when casting is unavailable. Render it for the
 * connect flow: on Android showCastDialog() only works while one is mounted, and on iOS 14+ the
 * first connect (local network permission) must come from a tap on it.
 */
export function getNativeCastButton(): GoogleCastModule['CastButton'] | null {
  return loadGoogleCast()?.CastButton ?? null;
}

/** Opens the system device picker. Resolves false when casting is unavailable. */
export async function showCastDialog(): Promise<boolean> {
  const mod = loadGoogleCast();
  if (!mod) return false;
  try {
    return await mod.CastContext.showCastDialog();
  } catch {
    return false;
  }
}

/** Ends the current session (and stops the receiver app). */
export async function endCastSession(): Promise<void> {
  const mod = loadGoogleCast();
  if (!mod) return;
  try {
    await mod.CastContext.getSessionManager().endCurrentSession(true);
  } catch {
    // Session already gone.
  }
}

export interface CastHookState {
  /** Native module present (the Cast UI can be offered at all). */
  supported: boolean;
  /** At least one receiver was discovered on the network (or a session exists). */
  devicesAvailable: boolean;
  connecting: boolean;
  client: RemoteMediaClient | null;
  device: Device | null;
  mediaStatus: MediaStatus | null;
  /** Remote position in seconds, polled every second while connected. */
  streamPosition: number | null;
}

const NO_CAST: CastHookState = {
  supported: false,
  devicesAvailable: false,
  connecting: false,
  client: null,
  device: null,
  mediaStatus: null,
  streamPosition: null,
};

function useNoCast(): CastHookState {
  return NO_CAST;
}

function makeUseCast(mod: GoogleCastModule): () => CastHookState {
  return function useCastNative(): CastHookState {
    const castState = mod.useCastState();
    const client = mod.useRemoteMediaClient();
    const device = mod.useCastDevice();
    const mediaStatus = mod.useMediaStatus();
    const streamPosition = mod.useStreamPosition(1);
    return {
      supported: true,
      devicesAvailable: castState != null && castState !== 'noDevicesAvailable',
      connecting: castState === 'connecting',
      client,
      device,
      mediaStatus,
      streamPosition,
    };
  };
}

/**
 * Cast state for the player. Picked once at module load: availability can't change at runtime,
 * so the same hooks run on every render (rules-of-hooks safe).
 */
export const useCastState: () => CastHookState = (() => {
  const mod = loadGoogleCast();
  return mod ? makeUseCast(mod) : useNoCast;
})();
