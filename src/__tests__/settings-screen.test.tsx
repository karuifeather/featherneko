import React from 'react';
import renderer, { act } from 'react-test-renderer';
import settingsReducer from '@/state/settingsSlice';

const mockPush = jest.fn();
const mockDispatch = jest.fn();
let mockState: Record<string, unknown> = {};
// RTK / immer ship ESM that jest can't load here; a minimal createSlice is enough for these screens.
jest.mock('@reduxjs/toolkit', () => ({
  createSlice: ({ name, initialState, reducers }: { name: string; initialState: unknown; reducers: Record<string, unknown> }) => {
    const actions: Record<string, (payload?: unknown) => { type: string; payload?: unknown }> = {};
    Object.keys(reducers).forEach((k) => {
      actions[k] = (payload?: unknown) => ({ type: `${name}/${k}`, payload });
    });
    return { actions, reducer: (state: unknown = initialState) => state };
  },
}));
jest.mock('redux-persist', () => ({ REHYDRATE: 'persist/REHYDRATE' }));
jest.mock('react-redux', () => ({
  useSelector: (sel: (s: unknown) => unknown) => sel(mockState),
  useDispatch: () => mockDispatch,
}));
function mockMarker(name: string, label: string) {
  const mockReact = require('react');
  const { Text } = require('react-native');
  return { [name]: () => mockReact.createElement(Text, null, label) };
}
jest.mock('expo-router', () => {
  const { useEffect } = require('react');
  return {
    useRouter: () => ({ push: mockPush, back: jest.fn() }),
    useFocusEffect: (cb: () => void) => useEffect(cb, [cb]),
  };
});
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '9.9.9' } } }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@fortawesome/react-native-fontawesome', () => {
  const mockReact = require('react');
  return {
    FontAwesomeIcon: (p: { icon?: { iconName?: string }; color?: string; size?: number }) =>
      mockReact.createElement('FontAwesomeIcon', { icon: p.icon?.iconName, color: p.color, size: p.size }),
  };
});
jest.mock('@/components/overlay-header', () => ({ OVERLAY_HEADER_ROW_HEIGHT: 48, OverlayHeader: () => null }));
jest.mock('@/components/settings/streaming-mode-settings-block', () => {
  return mockMarker('StreamingModeSettingsBlock', 'STREAMING_MODE_BLOCK');
});
jest.mock('@/components/settings/real-debrid-settings-block', () => {
  return mockMarker('DebridSettingsBlock', 'DEBRID_BLOCK');
});
jest.mock('@/components/settings/torrent-settings-block', () => {
  return mockMarker('TorrentSettingsBlock', 'TORRENT_BLOCK');
});
jest.mock('@/components/settings/direct-settings-block', () => {
  return mockMarker('DirectSettingsBlock', 'DIRECT_BLOCK');
});
jest.mock('@/components/settings/app-update-settings-block', () => {
  return mockMarker('AppUpdateSettingsBlock', 'APP_UPDATE_BLOCK');
});
jest.mock('@/updates/appUpdate', () => ({ isInAppUpdateSupported: () => true }));
jest.mock('@/downloads/downloadManager', () => ({ isDownloadsSupported: () => true }));
jest.mock('@/utils/reminders', () => ({
  areRemindersAvailable: () => true,
  requestReminderPermission: jest.fn().mockResolvedValue(true),
  REMINDERS_UNAVAILABLE_MESSAGE: 'unavailable',
}));
jest.mock('@/utils/direct/match', () => ({ clearDirectCache: jest.fn() }));
jest.mock('@/utils/direct/race', () => ({ clearDirectWatchCache: jest.fn() }));
jest.mock('@/utils/localServer', () => ({ clearLocalTorrentCache: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/utils/streamCache', () => ({ clearResolvedStreamCache: jest.fn() }));
jest.mock('@/utils/torrent/search', () => ({ clearTorrentSearchCache: jest.fn() }));
jest.mock('@/cache', () => ({ clearDiscoveryCachesOnly: jest.fn().mockResolvedValue(undefined) }));
const mockClearResponseCaches = jest.fn().mockResolvedValue(undefined);
jest.mock('@/cache/clearActions', () => ({
  clearResponseCaches: () => mockClearResponseCaches(),
  clearStreamingMappingCaches: jest.fn().mockResolvedValue(undefined),
  clearEverything: jest.fn().mockResolvedValue(undefined),
  resetSourceState: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/cache/metrics/liveState', () => ({
  readLiveCacheState: () =>
    Promise.resolve({
      sources: [],
      namespaces: [
        { namespace: 'A', entries: 3, negativeEntries: 0 },
        { namespace: 'B', entries: 4, negativeEntries: 0 },
      ],
    }),
}));
jest.mock('@/cache/metrics', () => ({
  getCacheMetricsSnapshot: () => ({}),
  buildCacheInsightsViewModel: () => ({ hasData: true, cacheHitRate: 0.42, requestsAvoidedTotal: 1234 }),
}));
jest.mock('@/vault/actions', () => ({ disableVault: jest.fn() }));

import SettingsScreen from '../../app/(root)/(tabs)/settings';

beforeEach(() => {
  mockState = { settings: settingsReducer(undefined, { type: '@@init' }) };
});

async function renderScreen() {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<SettingsScreen />);
  });
  return tree;
}

/** Press the nearest pressable ancestor of the host Text whose content is `label`. */
async function pressText(tree: renderer.ReactTestRenderer, label: string) {
  const textNode = tree.root.find((n) => n.type === ('Text' as never) && n.props.children === label);
  let node: renderer.ReactTestInstance | null = textNode;
  while (node && !node.props.onPress) node = node.parent;
  await node?.props.onPress();
}

describe('SettingsScreen', () => {
  it('renders every section in order with cache stats', async () => {
    const tree = await renderScreen();
    const json = JSON.stringify(tree.toJSON());
    const order = [
      'Playback',
      'Appearance',
      'Notifications',
      'Discover',
      'Cache & Data',
      'History',
      'Advanced',
      'App updates',
      'About',
    ].map((label) => json.indexOf(`"${label}"`));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(json).toContain('42% hit · 1.2k avoided');
    expect(json).toContain('7 cached entries in 2 groups');
    expect(json).toContain('APP_UPDATE_BLOCK');
    expect(json).toContain('"9.9.9"');
    expect(json).not.toContain('STREAMING_MODE_BLOCK');
  });

  it('expands streaming & sources', async () => {
    const tree = await renderScreen();
    await act(async () => {
      tree.root.findByProps({ accessibilityLabel: 'Streaming and sources, collapsed' }).props.onPress();
    });
    const json = JSON.stringify(tree.toJSON());
    expect(json).toContain('STREAMING_MODE_BLOCK');
    expect(json).toContain('DEBRID_BLOCK');
    expect(json).toContain('TORRENT_BLOCK');
    expect(json).toContain('DIRECT_BLOCK');
  });

  it('confirms clearing the API cache through the dialog', async () => {
    const tree = await renderScreen();
    await act(async () => {
      tree.root.findByProps({ accessibilityLabel: 'Clear API cache' }).props.onPress();
    });
    expect(JSON.stringify(tree.toJSON())).toContain('Stream and ID mappings are kept.');
    await act(async () => {
      await pressText(tree, 'Clear');
    });
    expect(mockClearResponseCaches).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(tree.toJSON())).toContain('API cache cleared.');
  });

  it('clears watch history after confirming', async () => {
    mockDispatch.mockClear();
    const tree = await renderScreen();
    await act(async () => {
      tree.root.findByProps({ accessibilityLabel: 'Clear watch history' }).props.onPress();
    });
    await act(async () => {
      await pressText(tree, 'Clear');
    });
    expect(mockDispatch).toHaveBeenCalledWith({ type: 'watchHistory/clearAllHistory', payload: undefined });
    expect(mockDispatch).toHaveBeenCalledWith({ type: 'continueWatching/clearContinueWatching', payload: undefined });
    expect(JSON.stringify(tree.toJSON())).toContain('Watch history cleared.');
  });

  it('navigates from rows', async () => {
    const tree = await renderScreen();
    act(() => tree.root.findByProps({ accessibilityLabel: 'Open advanced settings' }).props.onPress());
    expect(mockPush).toHaveBeenCalledWith('/(root)/advanced-settings');
  });
});

describe('SettingsScreen snapshot', () => {
  it('renders collapsed, then expanded with the streaming cache dialog', async () => {
    const tree = await renderScreen();
    expect(tree.toJSON()).toMatchSnapshot('collapsed');
    await act(async () => {
      tree.root.findByProps({ accessibilityLabel: 'Streaming and sources, collapsed' }).props.onPress();
    });
    await act(async () => {
      tree.root.findByProps({ accessibilityLabel: 'Clear streaming cache' }).props.onPress();
    });
    expect(tree.toJSON()).toMatchSnapshot('expanded-dialog');
  });
});
