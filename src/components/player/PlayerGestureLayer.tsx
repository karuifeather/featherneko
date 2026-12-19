import React, { useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { classifyTap, tapZone, type TapZone } from './playerLogic';
const LONG_PRESS_MS = 450;
const MOVE_THRESHOLD = 10;
const TAP_MAX_MS = 280;

export interface GestureHandlers {
  onSingleTap: () => void;
  onDoubleTap: (zone: TapZone) => void;
  onLongPressStart: () => void;
  onLongPressEnd: () => void;
  onScrubStart: () => void;
  onScrubMove: (dx: number, width: number) => void;
  onScrubEnd: () => void;
  /** dy < 0 means swipe up. Only fired for gestures starting in the right half. */
  onVolumeStart: () => void;
  onVolumeMove: (dy: number, height: number) => void;
  onVolumeEnd: () => void;
  /** Only fired for vertical gestures starting in the left half. */
  onBrightnessStart: () => void;
  onBrightnessMove: (dy: number, height: number) => void;
  onBrightnessEnd: () => void;
}

/**
 * Transparent full-area touch layer: tap toggles controls, double-tap seeks,
 * long-press = 2x, horizontal drag = scrub, right-half vertical drag = volume, left-half = brightness.
 * Uses PanResponder (JS-only, no worklets) with handlers read through a ref.
 */
export function PlayerGestureLayer({ handlers }: { handlers: GestureHandlers }) {
  const h = useRef(handlers);
  h.current = handlers;
  const size = useRef({ w: 0, h: 0 });

  const state = useRef({
    startX: 0,
    startAt: 0,
    mode: 'none' as 'none' | 'scrub' | 'volume' | 'brightness',
    moved: false,
    longActive: false,
    longTimer: null as ReturnType<typeof setTimeout> | null,
    lastTapAt: 0,
    lastZone: 'center' as TapZone,
    multiUntil: 0,
  }).current;

  const responder = useMemo(() => {
    const clearLong = () => {
      if (state.longTimer) {
        clearTimeout(state.longTimer);
        state.longTimer = null;
      }
    };
    const finish = (isTap: boolean) => {
      clearLong();
      if (state.longActive) {
        state.longActive = false;
        h.current.onLongPressEnd();
        return;
      }
      if (state.mode === 'scrub') h.current.onScrubEnd();
      else if (state.mode === 'volume') h.current.onVolumeEnd();
      else if (state.mode === 'brightness') h.current.onBrightnessEnd();
      else if (isTap && !state.moved) {
        const zone = tapZone(state.startX, size.current.w);
        // Single taps toggle controls immediately; a quick second tap is still a double-tap seek.
        const { kind, next } = classifyTap(state, Date.now(), zone);
        state.lastTapAt = next.lastTapAt;
        state.lastZone = next.lastZone;
        state.multiUntil = next.multiUntil;
        if (kind === 'double') h.current.onDoubleTap(zone);
        else h.current.onSingleTap();
      }
      state.mode = 'none';
    };

    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        state.startX = e.nativeEvent.locationX;
        state.startAt = Date.now();
        state.mode = 'none';
        state.moved = false;
        state.longActive = false;
        clearLong();
        state.longTimer = setTimeout(() => {
          state.longTimer = null;
          if (!state.moved) {
            state.longActive = true;
            h.current.onLongPressStart();
          }
        }, LONG_PRESS_MS);
      },
      onPanResponderMove: (_e, g) => {
        if (state.longActive) return;
        if (state.mode === 'none' && !state.moved) {
          if (Math.max(Math.abs(g.dx), Math.abs(g.dy)) < MOVE_THRESHOLD) return;
          state.moved = true;
          clearLong();
          if (Math.abs(g.dx) > Math.abs(g.dy)) {
            state.mode = 'scrub';
            h.current.onScrubStart();
          } else if (state.startX > size.current.w / 2) {
            state.mode = 'volume';
            h.current.onVolumeStart();
          } else {
            state.mode = 'brightness';
            h.current.onBrightnessStart();
          }
        }
        if (state.mode === 'scrub') h.current.onScrubMove(g.dx, size.current.w);
        else if (state.mode === 'volume') h.current.onVolumeMove(g.dy, size.current.h);
        else if (state.mode === 'brightness') h.current.onBrightnessMove(g.dy, size.current.h);
      },
      onPanResponderRelease: () => finish(Date.now() - state.startAt <= TAP_MAX_MS),
      onPanResponderTerminate: () => finish(false),
    });
  }, [state]);

  const onLayout = (e: LayoutChangeEvent) => {
    size.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height };
  };

  return (
    <View
      style={StyleSheet.absoluteFill}
      onLayout={onLayout}
      accessibilityLabel="Video. Tap to show controls, double tap to seek"
      {...responder.panHandlers}
    />
  );
}
