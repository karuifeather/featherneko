import React, { useEffect } from 'react';
import { Redirect, Stack, useSegments } from 'expo-router';
import { useSelector } from 'react-redux';
import type { RootState } from '@/state/store';
import { VaultGate } from '@/vault/VaultGate';
import { clearVaultCache } from '@/vault/memCache';
import { clearImageMemoryCache } from '@/utils/imageCache';
import { isInVaultSegments } from '@/vault/lockPolicy';
import { vaultLock } from '@/vault/vaultLock';

/** Mounted only while unlocked; its unmount (lock / disable / leave) drops in-memory vault data. */
function VaultShell() {
  // Leaving the vault drops its responses and decoded images (vault images are never on disk).
  useEffect(
    () => () => {
      clearVaultCache();
      void clearImageMemoryCache();
    },
    []
  );
  return <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }} />;
}

/**
 * Re-lock on any true exit from the vault group so a fresh entry always needs auth:
 * unmount of this layout (back/pop/redirect) and focus moving to a non-vault route while this
 * layout is still mounted underneath. In-vault navigation (tabs, details, watch, settings,
 * fullscreen/orientation) keeps the layout mounted and segments inside `vault`, so it never re-locks.
 */
function useRelockOnExit() {
  const segments = useSegments();
  const inVault = isInVaultSegments(segments as string[]);
  useEffect(() => {
    if (!inVault) vaultLock.lock();
  }, [inVault]);
  useEffect(() => () => vaultLock.lock(), []);
}

/**
 * Private area route group. Reachable only from the Settings row; not in the tab bar.
 * When the setting is off the route redirects home (no trace). Everything is behind VaultGate.
 */
export default function VaultLayout() {
  const enabled = useSelector((s: RootState) => s.settings?.vaultEnabled ?? false);
  useRelockOnExit();
  if (!enabled) return <Redirect href="/(root)/(tabs)/home" />;
  return (
    <VaultGate>
      <VaultShell />
    </VaultGate>
  );
}
