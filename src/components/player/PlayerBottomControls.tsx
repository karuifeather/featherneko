import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { usePlayerInsets } from './PlayerInsets';
import { PlayerScrubber, formatTime } from './PlayerScrubber';
import { SPACING } from '@/constants/designTokens';

interface PlayerBottomControlsProps {
  currentTime: number;
  duration: number;
  bufferedEnd?: number;
  scrubberWidth: number;
  onScrubberLayout: (width: number) => void;
  onSeek?: (x: number) => void;
  onScrubPreview?: (x: number | null) => void;
}

export function PlayerBottomControls({
  currentTime,
  duration,
  bufferedEnd,
  scrubberWidth,
  onScrubberLayout,
  onSeek,
  onScrubPreview,
}: PlayerBottomControlsProps) {
  const insets = usePlayerInsets();
  // Inline: the host screen already handles safe areas, so only the small player inset applies.
  const bottomSafe = insets.fullscreen ? insets.bottom + SPACING.lg : insets.bottom;

  return (
    <View style={[
        styles.container,
        {
          paddingTop: insets.fullscreen ? SPACING.md : 0,
          paddingBottom: insets.fullscreen ? bottomSafe : 12,
          paddingLeft: 12 + insets.left, paddingRight: 12 + insets.right,
        },
      ]} pointerEvents="box-none">
      <Text style={styles.time}>
        {formatTime(currentTime)}
        <Text style={styles.timeDim}> / {formatTime(duration)}</Text>
      </Text>
      <View style={styles.scrubberWrap}>
        <PlayerScrubber
          currentTime={currentTime}
          duration={duration}
          bufferedEnd={bufferedEnd}
          scrubberWidth={scrubberWidth}
          onScrubberLayout={onScrubberLayout}
          onSeek={onSeek}
          onScrubPreview={onScrubPreview}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: SPACING.base,
  },
  scrubberWrap: {
    flex: 1,
    minWidth: 0,
  },
  time: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  timeDim: { color: 'rgba(255,255,255,0.7)', fontWeight: '500' },
});
