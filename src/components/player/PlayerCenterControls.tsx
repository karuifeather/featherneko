import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import {
  faPlay,
  faPause,
  faRotateLeft,
  faRotateRight,
} from '@fortawesome/free-solid-svg-icons';
import { SPACING } from '@/constants/designTokens';

interface PlayerCenterControlsProps {
  isPlaying: boolean;
  onPlayPause: () => void;
  onSkipBack?: () => void;
  onSkipForward?: () => void;
  /** Smaller buttons, nudged upward (inline 16:9 player) so they clear subtitles and skip pills. */
  compact?: boolean;
}

export function PlayerCenterControls({
  isPlaying,
  onPlayPause,
  onSkipBack,
  onSkipForward,
  compact = false,
}: PlayerCenterControlsProps) {
  const showSkipButtons = onSkipBack != null && onSkipForward != null;

  return (
    <View style={[styles.container, compact && styles.containerCompact]} pointerEvents="box-none">
      <View style={styles.row}>
        {showSkipButtons && (
          <TouchableOpacity
            onPress={onSkipBack}
            style={styles.skipButton}
            hitSlop={8}
            accessibilityLabel="Skip back 10 seconds"
            accessibilityRole="button"
          >
            <View style={[styles.skipCircle, compact && styles.skipCircleCompact]}>
              <FontAwesomeIcon icon={faRotateLeft} size={22} color="rgba(255,255,255,0.92)" />
              <Text style={styles.skipNum}>10</Text>
            </View>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          onPress={onPlayPause}
          style={[styles.playButton, compact && styles.playButtonCompact]}
          hitSlop={8}
          accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
          accessibilityRole="button"
        >
          <FontAwesomeIcon
            icon={isPlaying ? faPause : faPlay}
            size={22}
            color="#ffffff"
          />
        </TouchableOpacity>

        {showSkipButtons && (
          <TouchableOpacity
            onPress={onSkipForward}
            style={styles.skipButton}
            hitSlop={8}
            accessibilityLabel="Skip forward 10 seconds"
            accessibilityRole="button"
          >
            <View style={[styles.skipCircle, compact && styles.skipCircleCompact]}>
              <FontAwesomeIcon icon={faRotateRight} size={22} color="rgba(255,255,255,0.92)" />
              <Text style={styles.skipNum}>10</Text>
            </View>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xl,
  },
  skipButton: {
    padding: 4,
    minWidth: 40,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipNum: {
    position: 'absolute',
    color: '#fff',
    fontSize: 8,
    fontWeight: '800',
    marginTop: 2,
  },
  containerCompact: {
    paddingBottom: SPACING.sm,
  },
  skipCircleCompact: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  playButtonCompact: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  playButton: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(0,0,0,0.38)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
