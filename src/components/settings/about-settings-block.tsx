import React from 'react';
import { Text, View } from 'react-native';
import Constants from 'expo-constants';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faInfoCircle } from '@fortawesome/free-solid-svg-icons';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';

/** Settings → About: app name, description, version and credit. */
export function AboutSettingsBlock() {
  const { hex } = useThemeColors();
  return (
    <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, padding: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <FontAwesomeIcon icon={faInfoCircle} color={ACCENT.primary} size={18} style={{ marginTop: 1 }} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: TYPOGRAPHY.cardTitle.fontSize, fontWeight: '600', color: hex.text }}>
            FeatherNeko
          </Text>
          <Text style={{ fontSize: 13, color: hex.textSecondary, marginTop: 6, lineHeight: 19 }}>
            Discover anime, track your watchlist, and stream episodes. Data from AniList, MyAnimeList, and Kitsu.
          </Text>
          {Constants.expoConfig?.version ? (
            <Text style={{ fontSize: 11, color: hex.textTertiary, marginTop: 10 }}>
              Version {Constants.expoConfig.version}
            </Text>
          ) : null}
          <Text style={{ fontSize: 11, color: hex.textTertiary, marginTop: 4 }}>
            Created by karuifeather.com
          </Text>
        </View>
      </View>
    </View>
  );
}
