import { useWindowDimensions } from 'react-native';

/** Shortest side (dp) from which a device counts as a tablet; phones stay below it in any orientation. */
export const TABLET_MIN_SHORT_SIDE = 600;
/** Window width (dp) from which a tablet gets the wide layouts. */
export const WIDE_MIN_WIDTH = 768;

export interface LayoutBreakpoint {
  width: number;
  /** Tablet-sized device (any orientation). */
  isTablet: boolean;
  /** Tablet with a wide window (landscape, or a large tablet in portrait). Phones never are. */
  isWide: boolean;
}

/**
 * Gated on the short side so landscape phones (e.g. 915x412) keep the phone layout.
 */
export function getBreakpoint(width: number, height: number): LayoutBreakpoint {
  const isTablet = Math.min(width, height) >= TABLET_MIN_SHORT_SIDE;
  return { width, isTablet, isWide: isTablet && width >= WIDE_MIN_WIDTH };
}

/**
 * Column count for a list: the phone count unless wide, then as many cells of about `minCellWidth`
 * as fit `width` (never fewer than the phone count).
 */
export function gridColumns(bp: LayoutBreakpoint, phoneColumns: number, minCellWidth: number): number {
  if (!bp.isWide) return phoneColumns;
  return Math.max(phoneColumns, Math.floor(bp.width / minCellWidth));
}

/** Cell width (percent string) for `cols` columns with `gapPercent` between neighbours. */
export function gridCellWidth(cols: number, gapPercent: number): `${number}%` {
  return `${Math.floor(((100 - gapPercent * (cols - 1)) / cols) * 100) / 100}%`;
}

export function useLayoutBreakpoint(): LayoutBreakpoint {
  const { width, height } = useWindowDimensions();
  return getBreakpoint(width, height);
}

/**
 * Style for cell `index` of a wide grid laid out with `justifyContent: 'flex-start'`: a fixed
 * percent width plus a right gap on every cell but the last in its row, so a short last row stays
 * left-aligned instead of spreading out.
 */
export function gridCellStyle(index: number, cols: number, gapPercent = 2) {
  return {
    width: gridCellWidth(cols, gapPercent),
    marginRight: index % cols === cols - 1 ? 0 : (`${gapPercent}%` as const),
  };
}
