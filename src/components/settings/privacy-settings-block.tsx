import React from 'react';
import { View } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '@/state/store';
import { setCrashReportsEnabled } from '@/state/settingsSlice';
import { isCrashReportingAvailable } from '@/crash';
import { SettingsRow } from '@/components/ui/settings-row';
import { useThemeColors } from '@/hooks/useThemeColors';
import { RADIUS } from '@/constants/designTokens';
import { SettingsSwitchRow } from '@/components/settings/settings-switch-row';

/** Settings → Privacy: opt-in crash reports (src/crash). */
export function PrivacySettingsBlock() {
  const dispatch = useDispatch();
  const { hex } = useThemeColors();
  const crashReportsEnabled = useSelector((state: RootState) => state.settings?.crashReportsEnabled ?? false);

  return (
    <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden', paddingHorizontal: 12 }}>
      {isCrashReportingAvailable() ? (
        <SettingsSwitchRow
          title="Send crash reports"
          subtitle="Share anonymous crash details (no account, tokens or vault data) to help fix bugs."
          value={crashReportsEnabled}
          onValueChange={(v) => dispatch(setCrashReportsEnabled(v))}
          last
        />
      ) : (
        <SettingsRow title="Send crash reports" subtitle="Not available in this build." />
      )}
    </View>
  );
}
