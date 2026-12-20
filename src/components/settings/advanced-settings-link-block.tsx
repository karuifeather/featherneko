import React from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faServer, faChevronRight } from '@fortawesome/free-solid-svg-icons';
import { SettingsRow } from '@/components/ui/settings-row';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';

export interface AdvancedSettingsLinkBlockProps {
  /** Short cache metrics preview shown on the right ("42% hit · 1.2k avoided"). */
  cachePreview: string | null;
}

/** Settings → "Advanced" row linking to the advanced settings screen. */
export function AdvancedSettingsLinkBlock({ cachePreview }: AdvancedSettingsLinkBlockProps) {
  const router = useRouter();
  const { hex } = useThemeColors();
  return (
    <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
      <SettingsRow
        icon={<FontAwesomeIcon icon={faServer} color={ACCENT.primary} size={18} />}
        title="Advanced"
        subtitle="Server, cache insights"
        onPress={() => router.push('/(root)/advanced-settings')}
        rightElement={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {cachePreview ? <Text style={{ fontSize: 12, color: hex.textSecondary, fontWeight: '500' }}>{cachePreview}</Text> : null}
            <FontAwesomeIcon icon={faChevronRight} size={12} color={hex.textTertiary} />
          </View>
        }
        accessibilityLabel="Open advanced settings"
      />
    </View>
  );
}
