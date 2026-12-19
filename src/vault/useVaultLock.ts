import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { vaultLock } from './vaultLock';

/**
 * Subscribe to lock state. While mounted it also re-locks whenever the app leaves the foreground.
 * (Idle timeout lives in the lock itself; call `touch` on interaction — VaultGate does this.)
 */
export function useVaultLock() {
  const unlocked = useSyncExternalStore(vaultLock.subscribe, vaultLock.isUnlocked, vaultLock.isUnlocked);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') vaultLock.lock();
    });
    return () => sub.remove();
  }, []);

  const touch = useCallback(() => vaultLock.touch(), []);
  return { unlocked, lock: vaultLock.lock, touch, controller: vaultLock };
}
