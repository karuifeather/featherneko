import { useWindowDimensions } from 'react-native';
import { getBreakpoint } from '@/hooks/useLayoutBreakpoint';

export const SHELF_GAP = 12;
export const SHELF_PAD = 16;

/** Smallest card width (dp) wide screens aim for; fixes how many cards are visible there. */
const WIDE_TARGET_CARD = 140;

/** Visible cards in a shelf: ~3 with a ~35% peek of the 4th on phones, more on wide screens. */
export function shelfVisibleCards(width: number, height: number): number {
  if (!getBreakpoint(width, height).isWide) return 3.35;
  return Math.max(3, Math.floor((width - SHELF_PAD) / (WIDE_TARGET_CARD + SHELF_GAP))) + 0.35;
}

/** Card size for `visible` cards across `screen` (a peek of the last one shows it scrolls). */
export function shelfCardSize(screen: number, visible: number): { width: number; height: number } {
  const width = Math.floor((screen - SHELF_PAD - SHELF_GAP * Math.floor(visible)) / visible);
  return { width, height: Math.round(width * 1.5) };
}

/**
 * Poster width so ~3 cards fit with a visible peek (~35%) of the 4th,
 * making horizontal scrolling obvious. Wide (tablet) screens show more, slightly larger cards.
 */
export function useShelfCardWidth(): { width: number; height: number } {
  const { width: screen, height } = useWindowDimensions();
  return shelfCardSize(screen, shelfVisibleCards(screen, height));
}
