import React, { createContext, useContext } from 'react';

export interface PlayerInsetsValue {
  top: number;
  bottom: number;
  left: number;
  right: number;
  fullscreen: boolean;
}

/**
 * Inline (portrait, 16:9 box) chrome insets. The screen hosting the inline player already
 * pads for the status bar, so the player must not add safe-area insets a second time.
 */
export const INLINE_PLAYER_INSETS: PlayerInsetsValue = {
  top: 4,
  bottom: 8,
  left: 0,
  right: 0,
  fullscreen: false,
};

const PlayerInsetsContext = createContext<PlayerInsetsValue | null>(null);

export const PlayerInsetsProvider = PlayerInsetsContext.Provider;

/** Insets for player chrome. Fullscreen insets are provided by the player; inline uses small fixed insets. */
export function usePlayerInsets(): PlayerInsetsValue {
  const ctx = useContext(PlayerInsetsContext);
  return ctx ?? INLINE_PLAYER_INSETS;
}

export function PlayerInsetsBoundary({
  value,
  children,
}: {
  value: PlayerInsetsValue;
  children: React.ReactNode;
}) {
  return <PlayerInsetsContext.Provider value={value}>{children}</PlayerInsetsContext.Provider>;
}
