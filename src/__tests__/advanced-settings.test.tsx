import React from 'react';
import renderer, { act } from 'react-test-renderer';

const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, back: mockBack }) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@fortawesome/react-native-fontawesome', () => ({ FontAwesomeIcon: () => null }));
jest.mock('@fortawesome/free-solid-svg-icons', () => ({
  faChevronLeft: {}, faChevronRight: {}, faChartLine: {}, faHeartPulse: {},
}));
const mockResetSourceState = jest.fn().mockResolvedValue(undefined);
jest.mock('@/cache/clearActions', () => ({ resetSourceState: () => mockResetSourceState() }));
jest.mock('@/cache/metrics/liveState', () => ({
  readLiveCacheState: () =>
    Promise.resolve({ sources: [], namespaces: [{ namespace: 'A', entries: 3, negativeEntries: 0 }, { namespace: 'B', entries: 4, negativeEntries: 0 }] }),
}));
jest.mock('@/components/settings/local-server-status-block', () => {
  const { Text } = require('react-native');
  return { LocalServerStatusBlock: () => <Text>SERVER_BLOCK</Text> };
});
jest.mock('@/components/ui/settings-row', () => {
  const { TouchableOpacity, Text } = require('react-native');
  return {
    SettingsRow: ({ title, onPress }: { title: string; onPress: () => void }) => (
      <TouchableOpacity onPress={onPress} accessibilityLabel={`row-${title}`}>
        <Text>{title}</Text>
      </TouchableOpacity>
    ),
  };
});
jest.mock('@/hooks/useThemeColors', () => ({
  useThemeColors: () => ({
    bg: '',
    hex: { text: '#fff', surface: '#111', textTertiary: '#888' },
  }),
}));

import AdvancedSettingsScreen from '../../app/(root)/advanced-settings';

describe('AdvancedSettingsScreen', () => {
  it('renders sections, opens cache insights and goes back', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<AdvancedSettingsScreen />);
    });
    const json = JSON.stringify(tree.toJSON());
    expect(json).toContain('Advanced');
    expect(json).toContain('Cache insights');
    expect(json).toContain('Background Server');
    expect(json).toContain('SERVER_BLOCK');

    act(() => tree.root.findByProps({ accessibilityLabel: 'row-Cache Insights' }).props.onPress());
    expect(mockPush).toHaveBeenCalledWith('/(root)/cache-insights');
    act(() => tree.root.findByProps({ accessibilityLabel: 'Go back' }).props.onPress());
    expect(mockBack).toHaveBeenCalled();
  });

  it('resets source health', async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<AdvancedSettingsScreen />);
    });
    await act(async () => {
      await tree.root.findByProps({ accessibilityLabel: 'row-Reset source health' }).props.onPress();
    });
    expect(mockResetSourceState).toHaveBeenCalledTimes(1);
  });
});
