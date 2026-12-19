import type { AppDispatch } from '@/state/store';
import { setVaultEnabled } from '@/state/settingsSlice';
import { wipeVault } from '@/state/vaultSlice';
import { destroyVaultStorage } from './secureStorage';
import { vaultLock } from './vaultLock';
import { clearImageMemoryCache } from '@/utils/imageCache';

/**
 * Turn the vault off and erase everything: slice state, encrypted blob + key, PIN, unlock state.
 * Images: vault screens load with cachePolicy 'memory' (never written to the expo-image disk
 * cache); the memory cache is cleared here and when the vault screens unmount.
 */
export async function disableVault(dispatch: AppDispatch): Promise<void> {
  dispatch(wipeVault());
  dispatch(setVaultEnabled(false));
  await vaultLock.reset();
  await destroyVaultStorage().catch(() => {});
  await clearImageMemoryCache();
}
