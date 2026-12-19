/**
 * OAuth tokens live in expo-secure-store (Keystore / Keychain), never in the redux-persist blob.
 * Web has no secure store: falls back to AsyncStorage (same exposure as any web session token).
 */
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import type { SyncProviderId } from './types';

export interface StoredToken {
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms; undefined = unknown. */
  expiresAt?: number;
}

const key = (p: SyncProviderId) => `sync.${p}.token.v1`;
const useSecure = Platform.OS !== 'web';

export async function loadToken(p: SyncProviderId): Promise<StoredToken | null> {
  try {
    const raw = useSecure ? await SecureStore.getItemAsync(key(p)) : await AsyncStorage.getItem(key(p));
    if (!raw) return null;
    const t = JSON.parse(raw) as StoredToken;
    return t && typeof t.accessToken === 'string' && t.accessToken ? t : null;
  } catch {
    return null;
  }
}

export async function saveToken(p: SyncProviderId, t: StoredToken): Promise<void> {
  const raw = JSON.stringify(t);
  if (useSecure) await SecureStore.setItemAsync(key(p), raw);
  else await AsyncStorage.setItem(key(p), raw);
}

export async function clearToken(p: SyncProviderId): Promise<void> {
  try {
    if (useSecure) await SecureStore.deleteItemAsync(key(p));
    else await AsyncStorage.removeItem(key(p));
  } catch {
    // ignore
  }
}
