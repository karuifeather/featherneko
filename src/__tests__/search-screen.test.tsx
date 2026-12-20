import React from 'react';
import renderer, { act } from 'react-test-renderer';

const mockPush = jest.fn();
const mockDispatch = jest.fn();
let mockState: Record<string, unknown> = {};
// RTK / immer ship ESM that jest can't load here; a minimal createSlice is enough for this screen.
jest.mock('@reduxjs/toolkit', () => ({
  createSlice: ({ name, initialState, reducers }: { name: string; initialState: unknown; reducers: Record<string, unknown> }) => {
    const actions: Record<string, (payload?: unknown) => { type: string; payload?: unknown }> = {};
    Object.keys(reducers).forEach((k) => {
      actions[k] = (payload?: unknown) => ({ type: `${name}/${k}`, payload });
    });
    return { actions, reducer: (state: unknown = initialState) => state };
  },
}));
jest.mock('react-redux', () => ({
  useSelector: (sel: (s: unknown) => unknown) => sel(mockState),
  useDispatch: () => mockDispatch,
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, back: jest.fn() }) }));
jest.mock('expo-haptics', () => ({ impactAsync: jest.fn(), ImpactFeedbackStyle: { Light: 'light' } }));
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
jest.mock('@/components/overlay-header', () => ({ OVERLAY_HEADER_ROW_HEIGHT: 48 }));
jest.mock('@/components/ui/image-with-fallback', () => {
  const mockReact = require('react');
  return {
    ImageWithFallback: (p: { source: { uri: string }; style: unknown }) =>
      mockReact.createElement('ImageWithFallback', { uri: p.source.uri, style: p.style }),
  };
});
jest.mock('@/components/ui/skeleton', () => {
  const mockReact = require('react');
  return { SearchResultSkeleton: () => mockReact.createElement('SearchResultSkeleton') };
});

function media(malId: number, english: string, extra: Record<string, unknown> = {}) {
  return {
    malId,
    anilistId: malId,
    title: { english, romaji: `${english} (romaji)`, native: null },
    synonyms: [],
    coverImage: `https://img/${malId}.jpg`,
    bannerImage: null,
    description: `<b>About</b> ${english}`,
    score: 80,
    popularity: 100,
    episodes: 12,
    format: 'TV',
    status: 'FINISHED',
    seasonYear: 2020,
    genres: [],
    nextAiring: null,
    provider: 'anilist',
    ...extra,
  };
}
const mockSearchAnime = jest.fn();
jest.mock('@/metadata', () => ({
  searchAnime: (...args: unknown[]) => mockSearchAnime(...args),
  useTrendingSuggestions: () => mockTrending,
}));
let mockTrending: ReturnType<typeof media>[] = [];
const mockSuggestTitle = jest.fn();
jest.mock('@/utils/searchSuggest', () => ({ suggestTitle: (...a: unknown[]) => mockSuggestTitle(...a) }));

import SearchResultsScreen from '../../app/(root)/(tabs)/search';

/** FlatList forwards element props (ListHeaderComponent…) to its host ScrollView; drop React internals. */
function treeJson(tree: renderer.ReactTestRenderer) {
  return JSON.stringify(tree.toJSON(), (k, v) => (k.startsWith('_') ? undefined : v));
}

/**
 * Snapshot of the host tree without element-valued props: FlatList forwards ListHeaderComponent /
 * ListEmptyComponent to its host ScrollView unrendered, and their rendered output is in the tree anyway.
 */
type HostNode = renderer.ReactTestRendererJSON;
function hostTree(node: HostNode | HostNode[] | string | null): unknown {
  if (node == null || typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(hostTree);
  const props = Object.fromEntries(Object.entries(node.props).filter(([, v]) => !React.isValidElement(v)));
  const out = { type: node.type, props, children: node.children ? node.children.map(hostTree) : null };
  Object.defineProperty(out, '$$typeof', { value: Symbol.for('react.test.json') });
  return out;
}
const snap = (tree: renderer.ReactTestRenderer) => hostTree(tree.toJSON());

async function flush() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

async function renderScreen() {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<SearchResultsScreen />);
  });
  return tree;
}

async function typeQuery(tree: renderer.ReactTestRenderer, q: string) {
  await act(async () => {
    tree.root.findByProps({ accessibilityLabel: 'Search anime' }).props.onChangeText(q);
  });
  await act(async () => {
    jest.advanceTimersByTime(400);
    await flush();
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-06-01T00:00:00Z'));
  mockState = { searchHistory: { recent: ['one piece'] }, settings: { matureContent: false, titleLanguage: 'english' } };
  mockTrending = [media(1, 'Frieren'), media(2, 'Dandadan')];
  mockSearchAnime.mockReset();
  mockSuggestTitle.mockReset().mockResolvedValue(null);
  mockDispatch.mockReset();
  mockPush.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('SearchResultsScreen', () => {
  it('shows recent searches, trending and genres before a query', async () => {
    const tree = await renderScreen();
    const json = treeJson(tree);
    expect(json).toContain('Recent searches');
    expect(json).toContain('one piece');
    expect(json).toContain('Trending now');
    expect(json).toContain('Frieren');
    expect(json).toContain('Browse by genre');
    expect(mockSearchAnime).not.toHaveBeenCalled();
  });

  it('searches as you type and renders ranked results', async () => {
    mockSearchAnime.mockResolvedValue({ data: [media(10, 'Naruto'), media(11, 'Naruto Shippuden', { score: 90 })] });
    const tree = await renderScreen();
    await typeQuery(tree, 'naruto');
    expect(mockSearchAnime).toHaveBeenCalledWith('naruto', {});
    const json = treeJson(tree);
    expect(json).toContain('Naruto Shippuden');
    expect(json).toContain('Sort');

    act(() => tree.root.findByProps({ accessibilityLabel: 'Naruto. Double tap to open.' }).props.onPress());
    expect(mockPush).toHaveBeenCalledWith('/(root)/anime/details/10');
    expect(mockDispatch).toHaveBeenCalledWith({ type: 'searchHistory/addRecentSearch', payload: 'naruto' });
  });

  it('runs a recent search when tapped', async () => {
    mockSearchAnime.mockResolvedValue({ data: [media(30, 'One Piece')] });
    const tree = await renderScreen();
    await act(async () => {
      tree.root.findByProps({ accessibilityLabel: 'Search one piece' }).props.onPress();
      await flush();
    });
    expect(mockDispatch).toHaveBeenCalledWith({ type: 'searchHistory/addRecentSearch', payload: 'one piece' });
    expect(mockSearchAnime).toHaveBeenCalledWith('one piece', {});
    expect(tree.root.findByProps({ accessibilityLabel: 'Search anime' }).props.value).toBe('one piece');
  });

  it('shows an error with retry when the search fails', async () => {
    mockSearchAnime.mockRejectedValue(new Error('offline'));
    const tree = await renderScreen();
    await typeQuery(tree, 'naruto');
    expect(treeJson(tree)).toContain('Failed to load results. Check your connection.');
  });

  it('applies a genre filter from the filter sheet', async () => {
    mockSearchAnime.mockResolvedValue({ data: [media(20, 'Haikyu')] });
    const tree = await renderScreen();
    await act(async () => {
      tree.root.findByProps({ accessibilityLabel: 'Filters' }).props.onPress();
    });
    expect(treeJson(tree)).toContain('Show results');
    await act(async () => {
      tree.root.findByProps({ accessibilityLabel: 'Browse Sports' }).props.onPress();
      await flush();
    });
    expect(mockSearchAnime).toHaveBeenCalledWith('', { genre: 'Sports' });
    expect(tree.root.findByProps({ accessibilityLabel: 'Filters, 1 active' })).toBeTruthy();
    expect(tree.root.findByProps({ accessibilityLabel: 'Remove filter Sports' })).toBeTruthy();
  });
});

describe('SearchResultsScreen snapshot', () => {
  it('renders discovery, results, sort, filter sheet, typo fix and empty states', async () => {
    mockSuggestTitle.mockResolvedValue('Naruto');
    mockSearchAnime.mockResolvedValue({ data: [media(10, 'Naruto'), media(11, 'Naruto Shippuden', { score: 90, seasonYear: null, episodes: null })] });
    const tree = await renderScreen();
    expect(snap(tree)).toMatchSnapshot('discovery');
    await typeQuery(tree, 'narto');
    expect(snap(tree)).toMatchSnapshot('results-hint');
    await act(async () => {
      tree.root.findAllByProps({ accessibilityLabel: 'Sort by score' })[0].props.onPress();
    });
    expect(snap(tree)).toMatchSnapshot('sorted');
    await act(async () => {
      tree.root.findByProps({ accessibilityLabel: 'Filters' }).props.onPress();
    });
    await act(async () => {
      tree.root.findAllByProps({ accessibilityRole: 'button' }).find((n) => n.findAllByType('Text' as never).some((t) => t.props.children === '2025'))?.props.onPress();
      await flush();
    });
    expect(snap(tree)).toMatchSnapshot('sheet');
    mockSearchAnime.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [media(12, 'Naruto')] });
    await typeQuery(tree, 'xyzq');
    expect(snap(tree)).toMatchSnapshot('applied');
    mockSearchAnime.mockResolvedValue({ data: [] });
    mockSuggestTitle.mockResolvedValue(null);
    await typeQuery(tree, 'zzzz');
    expect(snap(tree)).toMatchSnapshot('empty');
  });
});
