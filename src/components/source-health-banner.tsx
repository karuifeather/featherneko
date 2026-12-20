import React from 'react';
import { Text, View } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faCloud } from '@fortawesome/free-solid-svg-icons';
import { useThemeColors } from '@/hooks/useThemeColors';
import { useSourceHealth } from '@/hooks/useSourceHealth';
import { SEMANTIC } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';

/** Message to show, or null: AniList health first, then "this screen is on fallback data". */
export function metadataBannerMessage(healthMessage: string | null, fallbackProvider?: string | null): string | null {
  if (healthMessage) return healthMessage;
  if (fallbackProvider) return `AniList is unavailable. Showing data from ${fallbackProvider}.`;
  return null;
}

/**
 * Subtle notice that metadata is coming from a fallback (Jikan / Kitsu) or the cache because
 * AniList is degraded. Renders nothing when AniList is fine. Reads existing health state only.
 */
export default function SourceHealthBanner({
  fallbackProvider,
  style,
}: {
  /** Display name of the provider this screen's data actually came from, when not AniList. */
  fallbackProvider?: string | null;
  style?: import('react-native').StyleProp<import('react-native').ViewStyle>;
}) {
  const { metadata } = useSourceHealth();
  const { hex } = useThemeColors();
  const message = metadataBannerMessage(metadata.message, fallbackProvider);
  if (!message) return null;
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: RADIUS.md,
          backgroundColor: hex.surface,
          borderWidth: 1,
          borderColor: hex.border,
        },
        style,
      ]}
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
    >
      <FontAwesomeIcon icon={faCloud} size={12} color={SEMANTIC.warning} />
      <Text style={{ flex: 1, fontSize: 12, color: hex.textSecondary }} numberOfLines={2}>
        {message}
      </Text>
    </View>
  );
}
