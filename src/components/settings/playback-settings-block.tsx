import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { setPlaybackPref, selectPlaybackPrefs } from '@/state/settingsSlice';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';
import { SettingsSwitchRow } from '@/components/settings/settings-switch-row';

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];

/** Settings → Playback: autoplay, skips, default speed, subtitles, data saver. */
export function PlaybackSettingsBlock() {
  const dispatch = useDispatch();
  const playback = useSelector(selectPlaybackPrefs);
  const { hex } = useThemeColors();

  return (
    <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden', paddingHorizontal: 12 }}>
      <SettingsSwitchRow
        title="Autoplay next episode"
        subtitle="Continue to the next episode automatically"
        value={playback.autoplayNext}
        onValueChange={(v) => dispatch(setPlaybackPref({ key: 'autoplayNext', value: v }))}
      />
      <SettingsSwitchRow
        title="Auto-skip intro/outro"
        subtitle="Skips openings and endings when available"
        value={playback.autoSkipIntro}
        onValueChange={(v) => dispatch(setPlaybackPref({ key: 'autoSkipIntro', value: v }))}
      />
      <SettingsSwitchRow
        title="Skip filler episodes"
        subtitle="Next episode and autoplay jump past filler on long series (data from animefillerlist.com)"
        value={playback.skipFiller}
        onValueChange={(v) => dispatch(setPlaybackPref({ key: 'skipFiller', value: v }))}
      />
      <View style={{ paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: hex.border }}>
        <Text style={{ fontSize: TYPOGRAPHY.cardTitle.fontSize, fontWeight: '600', color: hex.text }}>
          Default playback speed
        </Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          {SPEED_OPTIONS.map((sp) => {
            const active = playback.defaultSpeed === sp;
            return (
              <TouchableOpacity
                key={sp}
                onPress={() => dispatch(setPlaybackPref({ key: 'defaultSpeed', value: sp }))}
                accessibilityRole="button"
                accessibilityLabel={`Default speed ${sp}x`}
                style={{
                  flex: 1,
                  paddingVertical: 10,
                  borderRadius: RADIUS.button,
                  alignItems: 'center',
                  backgroundColor: active ? ACCENT.primary : hex.elevated,
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: '600', color: active ? ACCENT.primaryForeground : hex.textSecondary }}>
                  {sp}x
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
      <SettingsSwitchRow
        title="Subtitles on by default"
        subtitle="Turn captions on when a subtitle track exists"
        value={playback.subtitlesDefault}
        onValueChange={(v) => dispatch(setPlaybackPref({ key: 'subtitlesDefault', value: v }))}
      />
      <SettingsSwitchRow
        title="Data saver"
        subtitle="Prefer lower quality to use less data"
        value={playback.dataSaver}
        onValueChange={(v) => dispatch(setPlaybackPref({ key: 'dataSaver', value: v }))}
        last
      />
    </View>
  );
}
