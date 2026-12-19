import { effectiveOrder, formatCooldown, healthView, isEnabled, moveProvider, toggleProvider } from '../prefsLogic';

describe('vault playback prefs logic', () => {
  it('appends newly registered providers and drops removed ones', () => {
    expect(effectiveOrder(['a', 'b', 'c'], ['b', 'gone', 'b'])).toEqual(['b', 'a', 'c']);
    expect(effectiveOrder(['a', 'b'], [])).toEqual(['a', 'b']);
  });
  it('moves with clamping', () => {
    expect(moveProvider(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b']);
    expect(moveProvider(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c']);
    expect(moveProvider(['a', 'b', 'c'], 'b', 5)).toEqual(['a', 'c', 'b']);
    expect(moveProvider(['a'], 'x', 1)).toEqual(['a']);
  });
  it('toggles without duplicates', () => {
    expect(toggleProvider([], 'a', false)).toEqual(['a']);
    expect(toggleProvider(['a'], 'a', false)).toEqual(['a']);
    expect(toggleProvider(['a', 'b'], 'a', true)).toEqual(['b']);
    expect(isEnabled({ disabledProviders: ['a'] }, 'b')).toBe(true);
  });
  it('formats health', () => {
    expect(healthView(false, 0)).toEqual({ state: 'healthy' });
    expect(healthView(true, 1500)).toEqual({ state: 'cooling', seconds: 2 });
    expect(formatCooldown(75)).toBe('1m 15s');
    expect(formatCooldown(30)).toBe('30s');
  });
});
