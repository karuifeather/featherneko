import React, { useMemo, useRef } from 'react';
import { View, PanResponder, LayoutChangeEvent, StyleSheet } from 'react-native';
import { ACCENT } from '@/constants/colors';

export function formatTime(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

interface PlayerScrubberProps {
  currentTime: number;
  duration: number;
  /** End of buffered range in seconds (how far ahead is loaded) */
  bufferedEnd?: number;
  scrubberWidth: number;
  onScrubberLayout: (width: number) => void;
  onSeek?: (x: number) => void;
  /** Live drag position (x in track coords) while the thumb is dragged; null when the drag ends. */
  onScrubPreview?: (x: number | null) => void;
}

const THUMB = 12;

export function PlayerScrubber({
  currentTime,
  duration,
  bufferedEnd,
  scrubberWidth,
  onScrubberLayout,
  onSeek,
  onScrubPreview,
}: PlayerScrubberProps) {
  const cb = useRef({ onSeek, onScrubPreview, scrubberWidth });
  cb.current = { onSeek, onScrubPreview, scrubberWidth };
  const drag = useRef({ startX: 0, x: 0, moved: false });

  // Drag the thumb (or anywhere on the track); a release without movement is a tap-to-seek.
  const responder = useMemo(() => {
    const clampX = (x: number) => Math.max(0, Math.min(x, cb.current.scrubberWidth || x));
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !!cb.current.onSeek,
      onMoveShouldSetPanResponder: () => !!cb.current.onSeek,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        drag.current = { startX: e.nativeEvent.locationX, x: clampX(e.nativeEvent.locationX), moved: false };
      },
      onPanResponderMove: (_e, g) => {
        if (!drag.current.moved && Math.abs(g.dx) < 4) return;
        drag.current.moved = true;
        drag.current.x = clampX(drag.current.startX + g.dx);
        cb.current.onScrubPreview?.(drag.current.x);
      },
      onPanResponderRelease: () => {
        if (drag.current.moved) cb.current.onScrubPreview?.(null);
        cb.current.onSeek?.(drag.current.x);
      },
      onPanResponderTerminate: () => {
        if (drag.current.moved) cb.current.onScrubPreview?.(null);
      },
    });
  }, []);

  const progressRatio = duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const bufferedRatio =
    duration > 0 && bufferedEnd != null && bufferedEnd > 0
      ? Math.min(1, bufferedEnd / duration)
      : 0;

  return (
    <View style={styles.container}>
      {/* Inline: time left | progress bar | time right */}
      <View style={styles.timeAndTrackRow}>
        <View
          onLayout={(e: LayoutChangeEvent) =>
            onScrubberLayout(e.nativeEvent.layout.width)
          }
          style={styles.trackHitArea}
          accessibilityLabel={
            onSeek
              ? `Seek. ${formatTime(currentTime)} of ${formatTime(duration)}`
              : `Progress. ${formatTime(currentTime)} of ${formatTime(duration)}`
          }
          accessibilityRole={onSeek ? 'adjustable' : 'none'}
          {...(onSeek ? responder.panHandlers : {})}
        >
          <View style={styles.track} pointerEvents="none">
            {bufferedRatio > 0 && (
              <View
                style={[
                  styles.bufferedFill,
                  { width: `${bufferedRatio * 100}%` },
                ]}
              />
            )}
            <View
              style={[
                styles.progressFill,
                { width: `${progressRatio * 100}%` },
              ]}
            />
          </View>
          {onSeek && scrubberWidth > 0 ? (
            <View
              pointerEvents="none"
              style={[styles.thumb, { left: progressRatio * scrubberWidth - THUMB / 2 }]}
            />
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  timeAndTrackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  timePill: {
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    minWidth: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 8,
  },
  timeText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#ffffff',
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  trackHitArea: {
    flex: 1,
    height: 28,
    justifyContent: 'center',
    minWidth: 0,
  },
  track: {
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.3)',
    overflow: 'hidden',
  },
  bufferedFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(255,255,255,0.45)',
    borderRadius: 2,
  },
  thumb: {
    position: 'absolute',
    top: (28 - THUMB) / 2,
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    backgroundColor: ACCENT.primary,
  },
  progressFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: ACCENT.primary,
    borderRadius: 2,
  },
});
