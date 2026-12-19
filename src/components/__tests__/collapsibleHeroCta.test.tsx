import React from 'react';
import { Animated } from 'react-native';
import renderer, { act } from 'react-test-renderer';

jest.mock('@fortawesome/react-native-fontawesome', () => ({ FontAwesomeIcon: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
jest.mock('expo-haptics', () => ({}));
jest.mock('@/components/ui/image-with-fallback', () => ({ ImageWithFallback: () => null }));
jest.mock('@/components/ui/genre-tag', () => ({ GenreTag: () => null }));
jest.mock('@/components/smart-title', () => ({ SmartTitle: () => null }));

import { CollapsibleHero } from '@/components/collapsible-hero';

type Props = React.ComponentProps<typeof CollapsibleHero>;

function render(overrides: Partial<Props>) {
  const base: Props = {
    scrollY: new Animated.Value(0),
    heroUri: null,
    title: 'Show',
    inWatchlist: false,
    onBack: jest.fn(),
    onWatchPress: jest.fn(),
    onWatchlistPress: jest.fn(),
    watchLabel: 'Start Ep 1',
    isDark: true,
    insets: { top: 0 },
  };
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<CollapsibleHero {...base} {...overrides} />);
  });
  const rerender = (next: Partial<Props>) =>
    act(() => tree.update(<CollapsibleHero {...base} {...overrides} {...next} />));
  const cta = () =>
    tree.root.find((n) => n.props.accessibilityRole === 'button' && n.props.accessibilityState?.busy !== undefined);
  return { tree, rerender, cta };
}

describe('CollapsibleHero watch CTA', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('stays active with its real label while loading, and queues the tap until ready', () => {
    const onWatchPress = jest.fn();
    const { tree, rerender, cta } = render({ watchLoading: true, onWatchPress });

    expect(cta().props.disabled).toBe(false);
    expect(cta().props.accessibilityState).toEqual({ disabled: false, busy: true });
    expect(JSON.stringify(tree.toJSON())).toContain('Start Ep 1');
    expect(JSON.stringify(tree.toJSON())).not.toContain('Loading…');

    act(() => cta().props.onPress());
    expect(onWatchPress).not.toHaveBeenCalled();
    expect(JSON.stringify(tree.toJSON())).toContain('Opening…');

    rerender({ watchLoading: false, onWatchPress });
    expect(onWatchPress).toHaveBeenCalledTimes(1);
  });

  it('drops a queued tap when the data resolves to nothing playable', () => {
    const onWatchPress = jest.fn();
    const { tree, rerender, cta } = render({ watchLoading: true, onWatchPress });
    act(() => cta().props.onPress());
    rerender({ watchLoading: false, watchDisabled: true, watchLabel: 'Not yet released', onWatchPress });
    expect(onWatchPress).not.toHaveBeenCalled();
    expect(JSON.stringify(tree.toJSON())).toContain('Not yet released');
    expect(JSON.stringify(tree.toJSON())).not.toContain('Opening…');
  });

  it('fires immediately when ready and ignores repeat taps while opening', () => {
    const onWatchPress = jest.fn();
    const { cta } = render({ onWatchPress });
    act(() => cta().props.onPress());
    act(() => cta().props.onPress());
    expect(onWatchPress).toHaveBeenCalledTimes(1);
  });
});
