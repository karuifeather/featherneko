import { useEffect } from 'react';
import { useSegments } from 'expo-router';
import { useSelector } from 'react-redux';
import type { RootState } from '@/state/store';
import { isInVaultSegments } from '@/vault/lockPolicy';
import { setCrashReportingEnabled, setCrashReportingInVault } from '@/crash';

/**
 * Mounted inside PersistGate, so the persisted opt-in is known on first render. Starts / stops
 * crash reporting with the setting and tells the scrubber when the vault is on screen.
 */
export default function CrashReportingSync() {
  const enabled = useSelector((s: RootState) => Boolean(s.settings?.crashReportsEnabled));
  const segments = useSegments();
  const inVault = isInVaultSegments(segments as string[]);

  // Before the opt-in effect so a cold start straight into the vault never records a trail.
  useEffect(() => {
    setCrashReportingInVault(inVault);
  }, [inVault]);

  useEffect(() => {
    setCrashReportingEnabled(enabled);
  }, [enabled]);

  return null;
}
