/**
 * Encrypted redux-persist storage engine for the vault slice.
 *
 * - Data-encryption key (256-bit, random) lives in expo-secure-store (Keystore / Keychain).
 * - Blob is AES-256-GCM (node-forge) written to AsyncStorage under its own key, so the main
 *   persisted blob never contains vault data.
 * - Unreadable/tampered blobs decrypt to null => vault rehydrates empty (fail closed).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { getRandomBytes } from 'expo-crypto';
import { decryptString, encryptString, randomHex } from './crypto';

export const VAULT_DEK_KEY = 'vault.dek.v1';
export const VAULT_PERSIST_KEY = 'vault';

let dekPromise: Promise<string> | null = null;

async function loadDek(): Promise<string> {
  const existing = await SecureStore.getItemAsync(VAULT_DEK_KEY);
  if (existing && /^[0-9a-f]{64}$/.test(existing)) return existing;
  const fresh = randomHex(32, getRandomBytes);
  await SecureStore.setItemAsync(VAULT_DEK_KEY, fresh);
  return fresh;
}

function getDek(): Promise<string> {
  if (!dekPromise) dekPromise = loadDek().catch((e) => { dekPromise = null; throw e; });
  return dekPromise;
}

/** redux-persist `Storage` implementation. */
export const vaultEncryptedStorage = {
  async getItem(key: string): Promise<string | null> {
    const raw = await AsyncStorage.getItem(key);
    if (raw == null) return null;
    return decryptString(await getDek(), raw);
  },
  async setItem(key: string, value: string): Promise<void> {
    await AsyncStorage.setItem(key, encryptString(await getDek(), value, getRandomBytes));
  },
  async removeItem(key: string): Promise<void> {
    await AsyncStorage.removeItem(key);
  },
};

/** Irrecoverably destroys persisted vault data AND its key (used on disable). */
export async function destroyVaultStorage(): Promise<void> {
  dekPromise = null;
  await AsyncStorage.removeItem(`persist:${VAULT_PERSIST_KEY}`);
  await SecureStore.deleteItemAsync(VAULT_DEK_KEY);
}
