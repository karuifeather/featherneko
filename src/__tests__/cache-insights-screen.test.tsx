import React from 'react';
import { Alert } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import type { CacheMetricEventName } from '@/cache/metrics';

const mockState = { settings: { theme: 'dark' } };
jest.mock('react-redux', () => ({
  useSelector: (sel: (s: unknown) => unknown) => sel(mockState),
}));
jest.mock('expo-haptics', () => ({ impactAsync: jest.fn(), ImpactFeedbackStyle: { Light: 'light' } }));
const mockSetString = jest.fn().mockResolvedValue(true);
jest.mock('expo-clipboard', () => ({ setStringAsync: (s: string) => mockSetString(s) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-svg', () => {
  const mockReact = require('react');
  return {
    __esModule: true,
    default: (p: { children?: unknown }) => mockReact.createElement('Svg', p),
    Circle: (p: object) => mockReact.createElement('Circle', p),
  };
});
jest.mock('@fortawesome/react-native-fontawesome', () => {
  const mockReact = require('react');
  return {
    FontAwesomeIcon: (p: { icon?: { iconName?: string }; color?: string; size?: number }) =>
      mockReact.createElement('FontAwesomeIcon', { icon: p.icon?.iconName, color: p.color, size: p.size }),
  };
});
jest.mock('@/components/overlay-header', () => {
  const mockReact = require('react');
  return {
    OVERLAY_HEADER_ROW_HEIGHT: 48,
    DetailOverlayHeader: ({ title }: { title: string }) => mockReact.createElement('DetailOverlayHeader', { title }),
  };
});

const mockRefresh = jest.fn();
const mockResetCacheMetrics = jest.fn().mockResolvedValue(undefined);
const mockResetBaseline = jest.fn().mockResolvedValue(undefined);
let mockMetrics: { snapshot: unknown; isLoading: boolean; live: { sources: unknown[]; namespaces: unknown[] } };
jest.mock('@/cache/metrics', () => ({
  ...jest.requireActual('@/cache/metrics'),
  useCacheMetrics: () => ({ ...mockMetrics, refresh: mockRefresh }),
  resetCacheMetrics: () => mockResetCacheMetrics(),
  resetBaseline: () => mockResetBaseline(),
}));

import { getCacheMetricsSnapshot, recordCacheMetric, resetSessionMetrics } from '@/cache/metrics';
import { resetLifetimeMetrics } from '@/cache/metrics/cacheMetricsStore';
import CacheInsightsScreen from '../../app/(root)/cache-insights';

const NOW = new Date('2026-06-01T12:00:00Z').getTime();

function seedMetrics() {
  resetSessionMetrics();
  resetLifetimeMetrics();
  const events: [CacheMetricEventName, object?][] = [
    ['memory_hit', { namespace: 'HOME_FEED' }],
    ['memory_hit', { namespace: 'HOME_FEED' }],
    ['persistent_hit', { namespace: 'KITSU_EPISODES_PAGE' }],
    ['entity_hit', { namespace: 'KITSU_EPISODES_PAGE' }],
    ['cache_miss', { namespace: 'HOME_FEED' }],
    ['network_fetch_success', { namespace: 'HOME_FEED', source: 'anilist', durationMs: 450 }],
    ['network_request_sent', { source: 'anilist', host: 'graphql.anilist.co' }],
    ['request_avoided_fresh', { namespace: 'STREAMING_SERIES' }],
    ['request_avoided_negative', { namespace: 'STREAMING_SERIES' }],
    ['request_deduped', { namespace: 'HOME_FEED' }],
    ['episode_page_reconstructed_from_entities', { namespace: 'KITSU_EPISODES_PAGE' }],
    ['negative_hit', { namespace: 'STREAMING_SERIES' }],
    ['stale_served_on_error', { namespace: 'HOME_FEED' }],
    ['conditional_request_sent', { source: 'anilist' }],
    ['conditional_not_modified', { source: 'anilist', bytes: 4096 }],
    ['ttl_backoff_extended', { namespace: 'HOME_FEED' }],
    ['eviction_expired', { namespace: 'HOME_FEED' }],
    ['index_flush'],
    ['source_timeout', { source: 'anilist' }],
  ];
  for (const [name, payload] of events) recordCacheMetric(name, payload);
  return { ...getCacheMetricsSnapshot(), lastUpdated: NOW - 3 * 60_000 };
}

async function renderScreen() {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<CacheInsightsScreen />);
  });
  return tree;
}

const json = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  mockMetrics = {
    snapshot: seedMetrics(),
    isLoading: false,
    live: {
      sources: [
        { source: 'anilist', health: 'healthy', openUntil: 0, rateLimitedUntil: 0, backoffMs: 0, budgetRemaining: 80, budgetLimit: 90 },
        { source: 'kitsu', health: 'degraded', openUntil: 0, rateLimitedUntil: 0, backoffMs: 5000, budgetRemaining: 10, budgetLimit: 0 },
      ],
      namespaces: [{ namespace: 'HOME_FEED', entries: 12, negativeEntries: 1 }],
    },
  };
  mockRefresh.mockReset();
  mockSetString.mockClear();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('CacheInsightsScreen', () => {
  it('shows a spinner while loading', async () => {
    mockMetrics.isLoading = true;
    const tree = await renderScreen();
    expect(json(tree)).not.toContain('No metrics yet');
    expect(json(tree)).not.toContain('hit rate');
  });

  it('shows the empty state without data', async () => {
    resetSessionMetrics();
    resetLifetimeMetrics();
    mockMetrics = { snapshot: getCacheMetricsSnapshot(), isLoading: false, live: { sources: [], namespaces: [] } };
    const tree = await renderScreen();
    expect(json(tree)).toContain('No metrics yet');
  });

  it('renders the metric sections', async () => {
    const tree = await renderScreen();
    const out = json(tree);
    for (const label of [
      'hit rate',
      'Served from cache',
      'Where data came from',
      'Resilience',
      'Top namespaces',
      'Requests made vs avoided',
      'Sources',
      'Namespaces',
      'Evictions and index',
      'About these numbers',
    ]) {
      expect(out).toContain(label);
    }
    expect(out).toContain('3 min ago');
  });

  it('copies a summary and runs actions', async () => {
    const tree = await renderScreen();
    await act(async () => {
      await tree.root.findByProps({ accessibilityLabel: 'Start baseline' }).props.onPress();
    });
    expect(mockResetBaseline).toHaveBeenCalledTimes(1);
    expect(mockRefresh).toHaveBeenCalled();

    const pressText = async (label: string) => {
      let node: renderer.ReactTestInstance | null = tree.root.find(
        (n) => n.type === ('Text' as never) && n.props.children === label
      );
      while (node && !node.props.onPress) node = node.parent;
      await node?.props.onPress();
    };
    await act(async () => {
      await pressText('Copy');
    });
    expect(mockSetString).toHaveBeenCalledTimes(1);
    expect(mockSetString.mock.calls[0][0]).toMatch(/^Cache Insights\nCache hit rate: /);

    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await act(async () => {
      await pressText('Reset');
    });
    expect(alertSpy).toHaveBeenCalledWith('Reset cache metrics', expect.any(String), expect.any(Array));
    alertSpy.mockRestore();
  });
});

describe('CacheInsightsScreen snapshot', () => {
  it('renders lifetime, session, loading and empty states', async () => {
    const tree = await renderScreen();
    expect(tree.toJSON()).toMatchSnapshot('lifetime');
    await act(async () => {
      let node: renderer.ReactTestInstance | null = tree.root.find((n) => n.type === ('Text' as never) && n.props.children === 'Session');
      while (node && !node.props.onPress) node = node.parent;
      node?.props.onPress();
    });
    expect(tree.toJSON()).toMatchSnapshot('session');
    mockMetrics.isLoading = true;
    const t2 = await renderScreen();
    expect(t2.toJSON()).toMatchSnapshot('loading');
    resetSessionMetrics();
    resetLifetimeMetrics();
    mockMetrics = { snapshot: getCacheMetricsSnapshot(), isLoading: false, live: { sources: [], namespaces: [] } };
    const t3 = await renderScreen();
    expect(t3.toJSON()).toMatchSnapshot('empty');
  });
});
