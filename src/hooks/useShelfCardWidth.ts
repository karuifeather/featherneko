import { useWindowDimensions } from 'react-native';

export const SHELF_GAP = 12;
export const SHELF_PAD = 16;

/**
 * Poster width so ~3 cards fit with a visible peek (~35%) of the 4th,
 * making horizontal scrolling obvious.
 */
export function useShelfCardWidth(): { width: number; height: number } {
  const { width: screen } = useWindowDimensions();
  const width = Math.floor((screen - SHELF_PAD - SHELF_GAP * 3) / 3.35);
  return { width, height: Math.round(width * 1.5) };
}
