import React, { useState } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faCheck, faChevronDown, faChevronRight } from '@fortawesome/free-solid-svg-icons';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '@/state/store';
import { setTorrentPrefs, toggleTorrentProvider } from '@/state/settingsSlice';
import { SettingsRow } from '@/components/ui/settings-row';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';
import { TORRENT_PROVIDER_CATALOG } from '@/utils/torrent/providers';
import type { TorrentQualityFilter } from '@/utils/torrent/types';

const QUALITY_OPTIONS: { value: TorrentQualityFilter; label: string }[] = [
  { value: 'any', label: 'Any' },
  { value: '720p', label: '720p+' },
  { value: '1080p', label: '1080p+' },
  { value: '2160p', label: '4K only' },
];

export function TorrentSettingsBlock() {
  const dispatch = useDispatch();
  const torrentPrefs = useSelector(
    (state: RootState) => state.settings?.torrentPrefs
  );
  const { hex } = useThemeColors();
  const [sourcesExpanded, setSourcesExpanded] = useState(false);

  if (!torrentPrefs) return null;
  const enabledCount = torrentPrefs.enabledProviders.length;
  const totalCount = TORRENT_PROVIDER_CATALOG.length;

  return (
    <>
      <View style={{ borderTopWidth: 1, borderTopColor: hex.border }}>
        <SettingsRow
          title="Auto-pick top torrent"
          subtitle="Play highest-ranked release automatically without opening the picker"
          onPress={() =>
            dispatch(setTorrentPrefs({ autoPickTorrent: !torrentPrefs.autoPickTorrent }))
          }
          rightElement={
            torrentPrefs.autoPickTorrent ? (
              <FontAwesomeIcon icon={faCheck} color={ACCENT.primary} size={16} />
            ) : null
          }
          accessibilityLabel={`Auto-pick top torrent: ${torrentPrefs.autoPickTorrent ? 'on' : 'off'}`}
        />
      </View>

      <View style={{ borderTopWidth: 1, borderTopColor: hex.border }}>
        <TouchableOpacity
          onPress={() => setSourcesExpanded((v) => !v)}
          activeOpacity={0.75}
          style={{
            padding: 16,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
          accessibilityLabel={`Torrent sources: ${enabledCount} of ${totalCount} enabled. Tap to ${sourcesExpanded ? 'collapse' : 'expand'}.`}
          accessibilityRole="button"
        >
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text
              style={{
                fontSize: TYPOGRAPHY.caption.fontSize,
                fontWeight: '600',
                color: hex.textSecondary,
              }}
            >
              Torrent sources
            </Text>
            <Text
              style={{
                fontSize: TYPOGRAPHY.caption.fontSize,
                color: hex.textTertiary,
                marginTop: 2,
              }}
            >
              {enabledCount} of {totalCount} enabled · tap to configure
            </Text>
          </View>
          <FontAwesomeIcon
            icon={sourcesExpanded ? faChevronDown : faChevronRight}
            color={hex.textTertiary}
            size={14}
          />
        </TouchableOpacity>
        {sourcesExpanded &&
          TORRENT_PROVIDER_CATALOG.map((provider) => {
            const enabled = torrentPrefs.enabledProviders.includes(provider.id);
            return (
              <View key={provider.id} style={{ borderTopWidth: 1, borderTopColor: hex.border }}>
                <SettingsRow
                  title={provider.name}
                  subtitle={provider.description}
                  onPress={() => dispatch(toggleTorrentProvider(provider.id))}
                  rightElement={
                    enabled ? (
                      <FontAwesomeIcon icon={faCheck} color={ACCENT.primary} size={16} />
                    ) : null
                  }
                  accessibilityLabel={`${provider.name}: ${enabled ? 'enabled' : 'disabled'}`}
                />
              </View>
            );
          })}
      </View>

      <View style={{ borderTopWidth: 1, borderTopColor: hex.border, padding: 16 }}>
        <Text
          style={{
            fontSize: TYPOGRAPHY.caption.fontSize,
            fontWeight: '600',
            color: hex.textSecondary,
            marginBottom: 10,
          }}
        >
          Preferred quality
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {QUALITY_OPTIONS.map((option) => {
            const active = torrentPrefs.qualityFilter === option.value;
            return (
              <TouchableOpacity
                key={option.value}
                onPress={() => dispatch(setTorrentPrefs({ qualityFilter: option.value }))}
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: RADIUS.button,
                  backgroundColor: active ? ACCENT.primary : hex.elevated,
                  borderWidth: 1,
                  borderColor: active ? ACCENT.primary : hex.border,
                }}
                accessibilityLabel={`Quality filter ${option.label}`}
                accessibilityState={{ selected: active }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '600',
                    color: active ? ACCENT.primaryForeground : hex.textSecondary,
                  }}
                >
                  {option.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <View style={{ borderTopWidth: 1, borderTopColor: hex.border }}>
        <SettingsRow
          title="Exclude batch packs"
          subtitle="Hide season packs and multi-episode batches"
          onPress={() =>
            dispatch(setTorrentPrefs({ excludeBatch: !torrentPrefs.excludeBatch }))
          }
          rightElement={
            torrentPrefs.excludeBatch ? (
              <FontAwesomeIcon icon={faCheck} color={ACCENT.primary} size={16} />
            ) : null
          }
          accessibilityLabel={`Exclude batch packs: ${torrentPrefs.excludeBatch ? 'on' : 'off'}`}
        />
      </View>
    </>
  );
}
