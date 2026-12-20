import React, { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useThemeColors } from '@/hooks/useThemeColors';
import { useEdgeToEdgeInsets } from '@/hooks/useEdgeToEdgeInsets';
import { useConfirmDialog } from '@/hooks/useConfirmDialog';
import { useSettingsCacheStats } from '@/hooks/useSettingsCacheStats';
import { OverlayHeader } from '@/components/overlay-header';
import { isInAppUpdateSupported } from '@/updates/appUpdate';
import { VAULT_LABEL } from '@/vault/label';
import { SectionHeader } from '@/components/settings/settings-section-header';
import { SettingsConfirmDialog } from '@/components/settings/settings-confirm-dialog';
import { PlaybackSettingsBlock } from '@/components/settings/playback-settings-block';
import { AppearanceSettingsBlock } from '@/components/settings/appearance-settings-block';
import { NotificationsSettingsBlock } from '@/components/settings/notifications-settings-block';
import { DiscoverSettingsBlock } from '@/components/settings/discover-settings-block';
import { VaultSettingsBlock } from '@/components/settings/vault-settings-block';
import { CacheDataSettingsBlock } from '@/components/settings/cache-data-settings-block';
import { HistorySettingsBlock } from '@/components/settings/history-settings-block';
import { PrivacySettingsBlock } from '@/components/settings/privacy-settings-block';
import { AutoDownloadSettingsBlock } from '@/components/settings/auto-download-settings-block';
import { isDownloadsSupported } from '@/downloads/downloadManager';
import {
  StreamingSourcesToggle,
  StreamingSourcesSections,
} from '@/components/settings/streaming-sources-settings-block';
import { AdvancedSettingsLinkBlock } from '@/components/settings/advanced-settings-link-block';
import { AppUpdateSettingsBlock } from '@/components/settings/app-update-settings-block';
import { AboutSettingsBlock } from '@/components/settings/about-settings-block';

/**
 * Settings tab. Each section is a `<SectionHeader />` followed by its block from
 * src/components/settings; add new sections here in display order.
 */
export default function SettingsScreen() {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const { bg } = useThemeColors();
  const { overlayHeaderHeight, tabBarHeight } = useEdgeToEdgeInsets();
  const confirm = useConfirmDialog();
  const { cachePreview, cacheSummary, refreshCacheSummary } = useSettingsCacheStats();

  return (
    <View className={`flex-1 ${bg}`}>
      <ScrollView
        className={`flex-1 ${bg}`}
        contentContainerStyle={{
          padding: 20,
          paddingTop: overlayHeaderHeight + 20,
          paddingBottom: tabBarHeight + 40,
        }}
      >
        <SectionHeader label="Playback" first />
        <PlaybackSettingsBlock />

        <SectionHeader label="Appearance" />
        <AppearanceSettingsBlock />

        <SectionHeader label="Notifications" />
        <NotificationsSettingsBlock />

        <SectionHeader label="Discover" />
        <DiscoverSettingsBlock />

        <SectionHeader label={VAULT_LABEL} />
        <VaultSettingsBlock />

        <SectionHeader label="Privacy" />
        <PrivacySettingsBlock />

        <SectionHeader label="Cache & Data" />
        <CacheDataSettingsBlock
          showConfirm={confirm.show}
          cacheSummary={cacheSummary}
          refreshCacheSummary={refreshCacheSummary}
        />

        <SectionHeader label="History" />
        <HistorySettingsBlock showConfirm={confirm.show} />

        {isDownloadsSupported() ? (
          <>
            <SectionHeader label="Auto-download" />
            <AutoDownloadSettingsBlock />
          </>
        ) : null}

        <SectionHeader label="Advanced" />
        <StreamingSourcesToggle open={advancedOpen} onToggle={() => setAdvancedOpen((v) => !v)} />
        {advancedOpen ? <StreamingSourcesSections /> : null}
        <View style={{ height: 12 }} />
        <AdvancedSettingsLinkBlock cachePreview={cachePreview} />

        {isInAppUpdateSupported() ? (
          <>
            <SectionHeader label="App updates" />
            <AppUpdateSettingsBlock />
          </>
        ) : null}

        <SectionHeader label="About" />
        <AboutSettingsBlock />
      </ScrollView>
      <OverlayHeader />
      <SettingsConfirmDialog
        dialog={confirm.dialog}
        busy={confirm.busy}
        onDismiss={confirm.dismiss}
        onCancel={confirm.close}
        onConfirm={confirm.confirm}
      />
    </View>
  );
}
