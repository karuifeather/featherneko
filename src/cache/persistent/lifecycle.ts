/**
 * App lifecycle hooks for the persistent cache: on AppState 'background', flush the
 * write-behind index and run index-only eviction. Idempotent; installed lazily by cacheService.
 */

import { AppState, type AppStateStatus } from 'react-native';
import { flushIndex } from './cacheIndex';
import { runIndexEviction } from './eviction';

let installed = false;
let subscription: { remove: () => void } | null = null;

export async function onAppBackground(): Promise<void> {
  try {
    await flushIndex();
    await runIndexEviction();
  } catch {
    /* never throw from lifecycle */
  }
}

export function installCacheLifecycle(): void {
  if (installed) return;
  installed = true;
  try {
    subscription = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'background') onAppBackground().catch(() => {});
    });
  } catch {
    subscription = null;
  }
}

/** Tests. */
export function uninstallCacheLifecycle(): void {
  subscription?.remove();
  subscription = null;
  installed = false;
}
