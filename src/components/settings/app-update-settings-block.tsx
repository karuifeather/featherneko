import React from 'react';
import { ActivityIndicator, Linking, Switch, View } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChevronRight } from '@fortawesome/free-solid-svg-icons';
import { SettingsRow } from '@/components/ui/settings-row';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';
import {
  checkForUpdate,
  installedVersion,
  isInAppUpdateSupported,
  openUpdatePrompt,
  RELEASES_PAGE_URL,
  setAutoCheckUpdates,
  useAppUpdate,
} from '@/updates/appUpdate';

/** Settings → App updates: current version, manual check, auto-check toggle. */
export function AppUpdateSettingsBlock() {
  const { hex } = useThemeColors();
  const { status, update, error, autoCheck } = useAppUpdate();

  if (!isInAppUpdateSupported()) return null;

  const current = installedVersion() ?? 'unknown';
  const hasUpdate = !!update && (status === 'available' || status === 'downloading' || status === 'ready');

  let subtitle = `You have version ${current}.`;
  if (status === 'checking') subtitle = 'Checking GitHub for a new release…';
  else if (hasUpdate) subtitle = `Version ${update!.version} is ready to install. Tap to update.`;
  else if (status === 'up-to-date') subtitle = `You're on the latest version (${current}).`;
  else if (status === 'error' && error) subtitle = error;

  return (
    <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden', paddingHorizontal: 12 }}>
      <View style={{ borderBottomWidth: 1, borderBottomColor: hex.border }}>
        <SettingsRow
          title={hasUpdate ? 'Update available' : 'Check for updates'}
          subtitle={subtitle}
          onPress={() => {
            if (hasUpdate) openUpdatePrompt();
            else if (status !== 'checking') void checkForUpdate({ manual: true });
          }}
          rightElement={
            status === 'checking' ? (
              <ActivityIndicator size="small" color={ACCENT.primary} />
            ) : (
              <FontAwesomeIcon icon={faChevronRight} size={12} color={hex.textTertiary} />
            )
          }
          accessibilityLabel={hasUpdate ? `Install version ${update!.version}` : 'Check for updates'}
        />
      </View>
      <View style={{ borderBottomWidth: 1, borderBottomColor: hex.border }}>
        <SettingsRow
          title="Check automatically"
          subtitle="Look for a new release when the app opens."
          rightElement={
            <Switch
              value={autoCheck}
              onValueChange={(v) => void setAutoCheckUpdates(v)}
              trackColor={{ false: hex.elevated, true: ACCENT.primary }}
              accessibilityLabel="Check for updates automatically"
            />
          }
        />
      </View>
      <SettingsRow
        title="All releases"
        subtitle="Release notes and older versions on GitHub"
        onPress={() => Linking.openURL(RELEASES_PAGE_URL).catch(() => {})}
        rightElement={<FontAwesomeIcon icon={faChevronRight} size={12} color={hex.textTertiary} />}
      />
    </View>
  );
}
