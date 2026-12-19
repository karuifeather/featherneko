import React, { useState } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faCheck, faChevronDown, faChevronRight } from '@fortawesome/free-solid-svg-icons';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '@/state/store';
import { setDirectPrefs, toggleDirectProvider } from '@/state/settingsSlice';
import { SettingsRow } from '@/components/ui/settings-row';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';
import { DIRECT_PROVIDER_CATALOG } from '@/utils/direct/providers';
import { getDirectProviderStats } from '@/utils/direct/race';
import type { DirectProviderId } from '@/utils/direct/types';

export function DirectSettingsBlock() {
  const dispatch = useDispatch();
  const directPrefs = useSelector((state: RootState) => state.settings?.directPrefs);
  const { hex } = useThemeColors();
  const [providersExpanded, setProvidersExpanded] = useState(false);

  if (!directPrefs) return null;

  const stats = getDirectProviderStats();
  const pref = directPrefs.preferredProvider ?? 'auto';
  const enabledCount = directPrefs.enabledProviders.length;
  const totalCount = DIRECT_PROVIDER_CATALOG.length;

  return (
    <>
      <View style={{ padding: 16 }}>
        <Text
          style={{
            fontSize: TYPOGRAPHY.caption.fontSize,
            fontWeight: '600',
            color: hex.textSecondary,
            marginBottom: 8,
          }}
        >
          Direct provider selection
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <TouchableOpacity
            onPress={() => dispatch(setDirectPrefs({ preferredProvider: 'auto' }))}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: RADIUS.button,
              backgroundColor: pref === 'auto' ? ACCENT.primary : hex.elevated,
              borderWidth: 1,
              borderColor: pref === 'auto' ? ACCENT.primary : hex.border,
            }}
          >
            <Text
              style={{
                fontSize: 12,
                fontWeight: '600',
                color: pref === 'auto' ? ACCENT.primaryForeground : hex.textSecondary,
              }}
            >
              Auto (fastest wins)
            </Text>
          </TouchableOpacity>
          {DIRECT_PROVIDER_CATALOG.map((p) => {
            const active = pref === p.id;
            return (
              <TouchableOpacity
                key={p.id}
                onPress={() =>
                  dispatch(setDirectPrefs({ preferredProvider: p.id as DirectProviderId }))
                }
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: RADIUS.button,
                  backgroundColor: active ? ACCENT.primary : hex.elevated,
                  borderWidth: 1,
                  borderColor: active ? ACCENT.primary : hex.border,
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '600',
                    color: active ? ACCENT.primaryForeground : hex.textSecondary,
                  }}
                >
                  {p.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <View style={{ borderTopWidth: 1, borderTopColor: hex.border }}>
        <TouchableOpacity
          onPress={() => setProvidersExpanded((v) => !v)}
          activeOpacity={0.75}
          style={{
            padding: 16,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
          accessibilityLabel={`Direct streaming providers: ${enabledCount} of ${totalCount} enabled. Tap to ${providersExpanded ? 'collapse' : 'expand'}.`}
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
              Direct streaming providers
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
            icon={providersExpanded ? faChevronDown : faChevronRight}
            color={hex.textTertiary}
            size={14}
          />
        </TouchableOpacity>
        {providersExpanded &&
          DIRECT_PROVIDER_CATALOG.map((provider) => {
            const enabled = directPrefs.enabledProviders.includes(provider.id);
            const stat = stats[provider.id];
            const latencyNote =
              stat?.avgSeconds != null ? ` · ${stat.avgSeconds.toFixed(2)}s avg` : '';
            return (
              <View key={provider.id} style={{ borderTopWidth: 1, borderTopColor: hex.border }}>
                <SettingsRow
                  title={provider.name}
                  subtitle={`${provider.description}${latencyNote}`}
                  onPress={() => dispatch(toggleDirectProvider(provider.id))}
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
    </>
  );
}
