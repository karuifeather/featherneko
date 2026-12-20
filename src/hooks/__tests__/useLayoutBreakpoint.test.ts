import { getBreakpoint, gridCellStyle, gridCellWidth, gridColumns } from '../useLayoutBreakpoint';
import { shelfCardSize, shelfVisibleCards } from '../useShelfCardWidth';

describe('getBreakpoint', () => {
  it('keeps phones narrow in both orientations', () => {
    expect(getBreakpoint(412, 915)).toMatchObject({ isTablet: false, isWide: false });
    expect(getBreakpoint(915, 412)).toMatchObject({ isTablet: false, isWide: false });
    expect(getBreakpoint(360, 640).isWide).toBe(false);
  });

  it('treats small tablets in portrait as tablet but not wide', () => {
    expect(getBreakpoint(600, 960)).toMatchObject({ isTablet: true, isWide: false });
  });

  it('makes landscape and large portrait tablets wide', () => {
    expect(getBreakpoint(960, 600).isWide).toBe(true);
    expect(getBreakpoint(800, 1280).isWide).toBe(true);
    expect(getBreakpoint(1280, 800).isWide).toBe(true);
  });
});

describe('gridColumns', () => {
  it('returns the phone count unless wide', () => {
    expect(gridColumns(getBreakpoint(412, 915), 3, 150)).toBe(3);
    expect(gridColumns(getBreakpoint(915, 412), 1, 380)).toBe(1);
  });

  it('fits more columns on wide screens, never fewer than on phones', () => {
    expect(gridColumns(getBreakpoint(1280, 800), 3, 150)).toBe(8);
    expect(gridColumns(getBreakpoint(800, 1280), 1, 380)).toBe(2);
    expect(gridColumns(getBreakpoint(800, 1280), 3, 400)).toBe(3);
  });
});

describe('gridCellWidth', () => {
  it('splits the row minus gaps', () => {
    expect(gridCellWidth(1, 2)).toBe('100%');
    expect(gridCellWidth(2, 2)).toBe('49%');
    expect(gridCellWidth(4, 2)).toBe('23.5%');
    expect(gridCellWidth(3, 2)).toBe('32%');
  });
});

describe('gridCellStyle', () => {
  it('drops the gap on the last cell of each row', () => {
    expect(gridCellStyle(0, 3)).toEqual({ width: '32%', marginRight: '2%' });
    expect(gridCellStyle(2, 3)).toEqual({ width: '32%', marginRight: 0 });
    expect(gridCellStyle(5, 3).marginRight).toBe(0);
    expect(gridCellStyle(6, 3).marginRight).toBe('2%');
  });
});

describe('shelf card size', () => {
  it('keeps the phone formula unchanged', () => {
    // Previous formula: floor((screen - 16 - 36) / 3.35)
    for (const [w, h] of [[412, 915], [360, 640], [915, 412]]) {
      expect(shelfVisibleCards(w, h)).toBe(3.35);
      expect(shelfCardSize(w, 3.35).width).toBe(Math.floor((w - 16 - 36) / 3.35));
    }
  });

  it('shows more, not giant, cards on wide screens', () => {
    const visible = shelfVisibleCards(1280, 800);
    expect(visible).toBeGreaterThan(6);
    const { width } = shelfCardSize(1280, visible);
    expect(width).toBeGreaterThanOrEqual(130);
    expect(width).toBeLessThan(200);
  });
});
