import React from 'react';
import { Text, View } from 'react-native';
import { useSelector } from 'react-redux';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faSliders, faChevronDown, faChevronRight } from '@fortawesome/free-solid-svg-icons';
import { RootState } from '@/state/store';
import { getDebridToken } from '@/utils/streamingEnv';
import { SettingsRow } from '@/components/ui/settings-row';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT, SEMANTIC } from '@/constants/colors';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';
import { SectionHeader } from '@/components/settings/settings-section-header';
import { StreamingModeSettingsBlock } from '@/components/settings/streaming-mode-settings-block';
import { DebridSettingsBlock } from '@/components/settings/real-debrid-settings-block';
import { TorrentSettingsBlock } from '@/components/settings/torrent-settings-block';
import { DirectSettingsBlock } from '@/components/settings/direct-settings-block';

export interface StreamingSourcesToggleProps {
  open: boolean;
  onToggle: () => void;
}

/** Settings → Advanced: the "Streaming & sources" row that expands the sections below. */
export function StreamingSourcesToggle({ open, onToggle }: StreamingSourcesToggleProps) {
  const { hex } = useThemeColors();
  return (
    <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
      <SettingsRow
        icon={<FontAwesomeIcon icon={faSliders} color={ACCENT.primary} size={18} />}
        title="Streaming & sources"
        subtitle="Engine, Debrid, torrents, direct providers"
        onPress={onToggle}
        rightElement={
          <FontAwesomeIcon icon={open ? faChevronDown : faChevronRight} size={12} color={hex.textTertiary} />
        }
        accessibilityLabel={`Streaming and sources, ${open ? 'expanded' : 'collapsed'}`}
      />
    </View>
  );
}

/** Expanded "Streaming & sources": engine, Debrid & torrents, direct providers. */
export function StreamingSourcesSections() {
  const { hex } = useThemeColors();
  const streamingMode = useSelector(
    (state: RootState) => state.settings?.streamingMode ?? 'auto'
  );
  const debridProvider = useSelector(
    (state: RootState) => state.settings?.debridProvider ?? 'realdebrid'
  );
  const debridTokens = useSelector((state: RootState) => state.settings?.debridTokens);
  const realDebridApiToken = useSelector(
    (state: RootState) => state.settings?.realDebridApiToken ?? ''
  );
  const effectiveDebridToken = getDebridToken(
    debridProvider,
    debridTokens,
    realDebridApiToken
  );

  return (
    <View>
      <SectionHeader label="Streaming engine" />
      <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
        <StreamingModeSettingsBlock />
      </View>

      <SectionHeader label="Debrid & Torrents" />
      <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
        {streamingMode === 'debrid' && !effectiveDebridToken ? (
          <View style={{ padding: 16, borderBottomWidth: 1, borderBottomColor: hex.border }}>
            <Text
              style={{
                fontSize: TYPOGRAPHY.caption.fontSize,
                color: SEMANTIC.warning,
                lineHeight: 18,
              }}
            >
              Add an API key for your selected Debrid service below, or switch Streaming Engine to Auto / Torrent (P2P) / Direct.
            </Text>
          </View>
        ) : null}
        <DebridSettingsBlock />
        <TorrentSettingsBlock />
      </View>

      <SectionHeader label="Direct Streaming Providers" />
      <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
        <DirectSettingsBlock />
      </View>
    </View>
  );
}
