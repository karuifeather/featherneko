import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

interface PillProps {
  label: string;
  onPress: () => void;
  /** Screen-reader label (defaults to `label`), e.g. the full next-episode title. */
  accessibilityLabel?: string;
  /** Countdown seconds shown inside a ring */
  countdown?: number | null;
  onCancelCountdown?: () => void;
  /** Smaller pill for the inline (portrait 16:9) player. */
  compact?: boolean;
}

export function SkipPill({
  label,
  onPress,
  accessibilityLabel,
  countdown,
  onCancelCountdown,
  compact = false,
}: PillProps) {
  return (
    <View style={styles.row} pointerEvents="box-none">
      {countdown != null && onCancelCountdown ? (
        <TouchableOpacity
          onPress={onCancelCountdown}
          style={[styles.pill, compact && styles.pillCompact, styles.cancel]}
          accessibilityRole="button"
          accessibilityLabel="Cancel autoplay"
        >
          <Text style={[styles.text, compact && styles.textCompact]} numberOfLines={1}>
            Cancel
          </Text>
        </TouchableOpacity>
      ) : null}
      <TouchableOpacity
        onPress={onPress}
        style={[styles.pill, compact && styles.pillCompact, styles.shrink]}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
      >
        {countdown != null ? (
          <View style={[styles.ring, compact && styles.ringCompact]}>
            <Text style={styles.ringText}>{countdown}</Text>
          </View>
        ) : null}
        <Text
          style={[styles.text, compact && styles.textCompact, styles.shrink]}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {label}
        </Text>
        <Text style={styles.chev}>{'▶∣'}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  // maxWidth resolves against the pill column, which spans the player width.
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '62%' },
  shrink: { flexShrink: 1, minWidth: 0 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(20,20,22,0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.7)',
    borderRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    minHeight: 40,
  },
  pillCompact: {
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    minHeight: 32,
  },
  cancel: { borderColor: 'rgba(255,255,255,0.3)' },
  text: { color: '#fff', fontSize: 14, fontWeight: '700' },
  textCompact: { fontSize: 13 },
  chev: { color: '#fff', fontSize: 11 },
  ring: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#6ea8a8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringCompact: { width: 20, height: 20, borderRadius: 10 },
  ringText: { color: '#fff', fontSize: 12, fontWeight: '700' },
});
