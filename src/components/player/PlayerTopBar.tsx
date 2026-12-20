import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChromecast } from '@fortawesome/free-brands-svg-icons';
import { getNativeCastButton } from '@/utils/cast/googleCast';
import {
  faChevronLeft,
  faClosedCaptioning,
  faCompress,
  faExpand,
  faGear,
  faWindowRestore,
} from '@fortawesome/free-solid-svg-icons';
import { usePlayerInsets } from './PlayerInsets';
import * as Haptics from 'expo-haptics';
import { TYPOGRAPHY, SPACING } from '@/constants/designTokens';

interface PlayerTopBarProps {
  onBack: () => void;
  animeTitle?: string | null;
  episodeTitle?: string | null;
  episodeNumber?: number | null;
  onFullscreen?: () => void;
  isFullscreen?: boolean;
  onSettings?: () => void;
  onPip?: () => void;
  hasSubtitles?: boolean;
  subtitlesActive?: boolean;
  onSubtitlesPress?: () => void;
  /** Cast button (only passed when casting is supported and a receiver exists). */
  onCast?: () => void;
  castActive?: boolean;
  /** Dimmed icon: the current source can't be cast (press explains why). */
  castDisabled?: boolean;
}

export function PlayerTopBar({
  onBack,
  animeTitle,
  episodeTitle,
  episodeNumber,
  onFullscreen,
  isFullscreen = false,
  onSettings,
  onPip,
  hasSubtitles = false,
  subtitlesActive = false,
  onSubtitlesPress,
  onCast,
  castActive = false,
  castDisabled = false,
}: PlayerTopBarProps) {
  const NativeCastButton = onCast ? getNativeCastButton() : null;
  const insets = usePlayerInsets();
  const topSafe = insets.fullscreen ? insets.top + SPACING.sm : 2;

  const handleBack = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onBack();
  };

  const line1 = animeTitle ?? 'Anime';
  const line2 =
    episodeTitle && episodeTitle.trim()
      ? episodeTitle
      : episodeNumber != null
        ? `Episode ${episodeNumber}`
        : null;

  return (
    <View style={[
        styles.container,
        { paddingTop: topSafe, paddingLeft: 4 + insets.left, paddingRight: 4 + insets.right },
      ]} pointerEvents="box-none">
      <View style={styles.row}>
        <TouchableOpacity
          onPress={handleBack}
          style={styles.backButton}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityLabel="Go back"
          accessibilityRole="button"
        >
          <FontAwesomeIcon icon={faChevronLeft} size={18} color="rgba(255,255,255,0.95)" />
        </TouchableOpacity>
        <View style={styles.titleStack} pointerEvents="none">
          <Text
            style={styles.titleLine1}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {line1}
          </Text>
          {line2 ? (
            <Text
              style={styles.titleLine2}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {line2}
            </Text>
          ) : null}
        </View>
        {/* Inline space is tight: captions live in the settings sheet (gear); show CC only in fullscreen. */}
        {hasSubtitles && onSubtitlesPress && isFullscreen && (
          <TouchableOpacity
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onSubtitlesPress();
            }}
            style={styles.fullscreenButton}
            hitSlop={8}
            accessibilityLabel={subtitlesActive ? 'Subtitles menu (enabled)' : 'Subtitles menu (off)'}
            accessibilityRole="button"
          >
            <FontAwesomeIcon
              icon={faClosedCaptioning}
              size={16}
              color={subtitlesActive ? '#6ea8a8' : 'rgba(255,255,255,0.9)'}
            />
          </TouchableOpacity>
        )}
        {onCast && NativeCastButton && (castActive || !castDisabled) ? (
          // Native button: opens the system device picker itself (see getNativeCastButton).
          <View
            style={styles.fullscreenButton}
            accessible
            accessibilityLabel={castActive ? 'Cast (connected)' : 'Cast to a device'}
            accessibilityRole="button"
          >
            <NativeCastButton
              style={styles.nativeCastButton}
              tintColor={castActive ? '#6ea8a8' : 'rgba(255,255,255,0.95)'}
            />
          </View>
        ) : onCast ? (
          <TouchableOpacity
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onCast();
            }}
            style={styles.fullscreenButton}
            hitSlop={8}
            accessibilityLabel={
              castActive ? 'Cast (connected)' : castDisabled ? 'Cast (unavailable for this source)' : 'Cast to a device'
            }
            accessibilityRole="button"
          >
            <FontAwesomeIcon
              icon={faChromecast}
              size={16}
              color={castActive ? '#6ea8a8' : castDisabled ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.95)'}
            />
          </TouchableOpacity>
        ) : null}
        {onPip && (
          <TouchableOpacity
            onPress={onPip}
            style={styles.fullscreenButton}
            hitSlop={8}
            accessibilityLabel="Picture in picture"
            accessibilityRole="button"
          >
            <FontAwesomeIcon icon={faWindowRestore} size={16} color="rgba(255,255,255,0.95)" />
          </TouchableOpacity>
        )}
        {onSettings && (
          <TouchableOpacity
            onPress={onSettings}
            style={styles.fullscreenButton}
            hitSlop={8}
            accessibilityLabel="Playback settings"
            accessibilityRole="button"
          >
            <FontAwesomeIcon icon={faGear} size={16} color="rgba(255,255,255,0.95)" />
          </TouchableOpacity>
        )}
        {onFullscreen && (
          <TouchableOpacity
            onPress={onFullscreen}
            style={styles.fullscreenButton}
            hitSlop={8}
            accessibilityLabel={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            accessibilityRole="button"
          >
            <FontAwesomeIcon
              icon={isFullscreen ? faCompress : faExpand}
              size={16}
              color="rgba(255,255,255,0.95)"
            />
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 8,
    paddingBottom: 0,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  backButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleStack: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  titleLine1: {
    ...TYPOGRAPHY.cardTitle,
    color: 'rgba(255,255,255,0.95)',
    fontSize: 14,
  },
  titleLine2: {
    ...TYPOGRAPHY.caption,
    color: 'rgba(255,255,255,0.72)',
    marginTop: 0,
    fontSize: 12,
  },
  fullscreenButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nativeCastButton: {
    width: 36,
    height: 36,
  },
});
