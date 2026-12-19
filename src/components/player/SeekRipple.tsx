import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';

interface SeekRippleProps {
  side: 'left' | 'right';
  /** Accumulated seconds shown (e.g. 10, 20) */
  seconds: number;
  /** Changes on every tap to retrigger the animation */
  tick: number;
}

/** YouTube-style ripple + "+10s" feedback shown on a half of the video. */
export function SeekRipple({ side, seconds, tick }: SeekRippleProps) {
  const scale = useRef(new Animated.Value(0.6)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    scale.setValue(0.6);
    opacity.setValue(1);
    Animated.parallel([
      Animated.timing(scale, {
        toValue: 1.4,
        duration: 450,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        toValue: 0.0,
        duration: 650,
        delay: 150,
        useNativeDriver: true,
      }),
    ]).start();
  }, [tick, scale, opacity]);

  return (
    <View
      pointerEvents="none"
      style={[styles.zone, side === 'left' ? styles.left : styles.right]}
    >
      <Animated.View style={[styles.ripple, { opacity, transform: [{ scale }] }]} />
      <Animated.View style={[styles.label, { opacity }]}>
        <Text style={styles.arrow}>{side === 'left' ? '◀◀' : '▶▶'}</Text>
        <Text style={styles.text}>
          {side === 'left' ? '-' : '+'}
          {seconds}s
        </Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  zone: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: '38%',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  left: { left: 0 },
  right: { right: 0 },
  ripple: {
    position: 'absolute',
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  label: { alignItems: 'center' },
  arrow: { color: '#fff', fontSize: 16, letterSpacing: 2 },
  text: { color: '#fff', fontSize: 15, fontWeight: '700', marginTop: 2 },
});
