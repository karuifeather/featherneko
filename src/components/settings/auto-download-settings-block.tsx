import React from 'react';
import { View } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { selectAutoDownloadPrefs, setAutoDownloadPrefs } from '@/state/settingsSlice';
import { AUTO_DOWNLOAD_MAX_OPTIONS, type AutoDownloadScope } from '@/downloads/autoDownload';
import { useThemeColors } from '@/hooks/useThemeColors';
import { RADIUS } from '@/constants/designTokens';
import { SettingsSwitchRow } from '@/components/settings/settings-switch-row';
import { SettingsChipRow } from '@/components/settings/settings-chip-row';

/** Settings → Auto-download: next-episode downloads (src/downloads/autoDownload). Only shown where downloads work. */
export function AutoDownloadSettingsBlock() {
  const dispatch = useDispatch();
  const { hex } = useThemeColors();
  const autoDownload = useSelector(selectAutoDownloadPrefs);

  return (
    <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden', paddingHorizontal: 12 }}>
      <SettingsSwitchRow
        title="Auto-download next episode"
        subtitle="When you finish an episode, download the next one (if it has aired) for offline viewing. Not with in-app P2P streaming."
        value={autoDownload.enabled}
        onValueChange={(v) => dispatch(setAutoDownloadPrefs({ enabled: v }))}
        last={!autoDownload.enabled}
      />
      {autoDownload.enabled ? (
        <>
          <SettingsSwitchRow
            title="Wi-Fi only"
            subtitle="Never start auto-downloads on mobile data"
            value={autoDownload.wifiOnly}
            onValueChange={(v) => dispatch(setAutoDownloadPrefs({ wifiOnly: v }))}
          />
          <SettingsChipRow
            title="Max queued auto-downloads"
            options={AUTO_DOWNLOAD_MAX_OPTIONS.map((n) => ({ id: n, label: String(n) }))}
            value={autoDownload.maxQueued}
            onChange={(n) => dispatch(setAutoDownloadPrefs({ maxQueued: n }))}
          />
          <SettingsChipRow<AutoDownloadScope>
            title="Shows"
            subtitle={
              autoDownload.scope === 'selected'
                ? 'Turn it on per show from the episode menu (long-press an episode).'
                : 'Shows marked Watching or in Continue watching.'
            }
            options={[
              { id: 'watching', label: "All I'm watching" },
              { id: 'selected', label: 'Selected shows' },
            ]}
            value={autoDownload.scope}
            onChange={(v) => dispatch(setAutoDownloadPrefs({ scope: v }))}
          />
          <SettingsSwitchRow
            title="Delete watched auto-downloads"
            subtitle="Remove episodes that were auto-downloaded once you have watched them"
            value={autoDownload.deleteWatched}
            onValueChange={(v) => dispatch(setAutoDownloadPrefs({ deleteWatched: v }))}
            last
          />
        </>
      ) : null}
    </View>
  );
}
