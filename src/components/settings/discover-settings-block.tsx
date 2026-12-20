import React from 'react';
import { Alert, View } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { useRouter } from 'expo-router';
import { RootState } from '@/state/store';
import { setMatureContent } from '@/state/settingsSlice';
import { resetTaste } from '@/state/tasteSlice';
import { SettingsRow } from '@/components/ui/settings-row';
import { useThemeColors } from '@/hooks/useThemeColors';
import { RADIUS } from '@/constants/designTokens';
import { SettingsSwitchRow } from '@/components/settings/settings-switch-row';

/** Settings → Discover: mature content, taste profile, reset taste. */
export function DiscoverSettingsBlock() {
  const dispatch = useDispatch();
  const router = useRouter();
  const matureContent = useSelector((state: RootState) => state.settings?.matureContent ?? false);
  const { hex } = useThemeColors();

  return (
    <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden', paddingHorizontal: 12 }}>
      <SettingsSwitchRow
        title="Mature content (NSFW)"
        subtitle="Show the Ecchi genre in Search and allow Ecchi titles in Discover. Hide individual titles from your watchlist for privacy."
        value={matureContent}
        onValueChange={(v) => dispatch(setMatureContent(v))}
      />
      <SettingsRow
        title="Your taste profile"
        subtitle="See the genres and themes Discover recommends from, and edit your picks."
        onPress={() => router.push('/discover-taste')}
      />
      <SettingsRow
        title="Reset Discover taste"
        subtitle="Forget what Discover has learned. Your watchlist and history are kept."
        destructive
        onPress={() =>
          Alert.alert('Reset Discover taste?', 'Genre picks, likes and not-interested choices will be cleared.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Reset', style: 'destructive', onPress: () => dispatch(resetTaste()) },
          ])
        }
      />
    </View>
  );
}
