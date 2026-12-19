/** Default (native-backed) vault lock singleton. Import lock.ts for the pure factory in tests. */
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { getRandomBytes } from 'expo-crypto';
import { createVaultLock } from './lock';

export const vaultLock = createVaultLock({
  now: Date.now,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  rand: getRandomBytes,
  store: {
    get: (k) => SecureStore.getItemAsync(k),
    set: (k, v) => SecureStore.setItemAsync(k, v),
    del: (k) => SecureStore.deleteItemAsync(k),
  },
  auth: {
    available: async () => {
      try {
        return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
      } catch {
        return false;
      }
    },
    authenticate: async (promptMessage) => {
      try {
        // Device credential fallback is allowed (default), so no biometrics enrolled != locked out.
        const r = await LocalAuthentication.authenticateAsync({ promptMessage });
        return r.success;
      } catch {
        return false;
      }
    },
  },
});
