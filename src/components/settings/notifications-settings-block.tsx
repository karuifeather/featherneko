import React from 'react';
import { Alert, View } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '@/state/store';
import { setNewEpisodeAlerts, setAlarmStyleAlerts } from '@/state/settingsSlice';
import { areRemindersAvailable, requestReminderPermission, REMINDERS_UNAVAILABLE_MESSAGE } from '@/utils/reminders';
import { useThemeColors } from '@/hooks/useThemeColors';
import { RADIUS } from '@/constants/designTokens';
import { SettingsSwitchRow } from '@/components/settings/settings-switch-row';

/** Settings → Notifications: new episode alerts (asks for permission) and alarm-style alerts. */
export function NotificationsSettingsBlock() {
  const dispatch = useDispatch();
  const newEpisodeAlerts = useSelector((state: RootState) => state.settings?.newEpisodeAlerts ?? false);
  const alarmStyleAlerts = useSelector((state: RootState) => state.settings?.alarmStyleAlerts ?? false);
  const { hex } = useThemeColors();

  const handleToggleAlerts = async (value: boolean) => {
    if (!value) {
      dispatch(setNewEpisodeAlerts(false));
      return;
    }
    if (!areRemindersAvailable()) {
      Alert.alert('Not available yet', REMINDERS_UNAVAILABLE_MESSAGE);
      return;
    }
    const granted = await requestReminderPermission();
    if (!granted) {
      Alert.alert('Permission needed', 'Enable notifications for FeatherNeko in system settings.');
      return;
    }
    dispatch(setNewEpisodeAlerts(true));
  };

  return (
    <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden', paddingHorizontal: 12 }}>
      <SettingsSwitchRow
        title="New episode alerts"
        subtitle="Get notified when episodes of anime you're watching or plan to watch air"
        value={newEpisodeAlerts}
        onValueChange={handleToggleAlerts}
      />
      <SettingsSwitchRow
        title="Alarm-style alerts"
        subtitle="Loud alert with sound and vibration, shown on the lock screen (Android). Applies to episode alerts and calendar reminders."
        value={alarmStyleAlerts}
        onValueChange={(v) => dispatch(setAlarmStyleAlerts(v))}
        last
      />
    </View>
  );
}
