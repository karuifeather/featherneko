const mockClearBuckets = jest.fn().mockResolvedValue(undefined);
jest.mock('../index', () => ({ clearBuckets: (b?: string[]) => mockClearBuckets(b) }));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { POLICIES } from '../policies';
import {
  clearResponseCaches,
  clearStreamingMappingCaches,
  clearEverything,
  resetSourceState,
  responseCacheNamespaces,
} from '../clearActions';
import { getSourceSnapshot, markFailure } from '../source/sourceHealth';
import { CIRCUIT_CONFIG } from '../source/sourceConfig';

describe('clear actions', () => {
  beforeEach(() => mockClearBuckets.mockClear());

  it('response caches exclude mappings, streaming and preferences but cover every other policy', async () => {
    await clearResponseCaches();
    const ns = mockClearBuckets.mock.calls[0][0] as string[];
    for (const keep of ['STREAMING_SERIES', 'SLUG_CACHE', 'PROVIDER_SHOW_MAP', 'KITSU_ID_MAP', 'ID_MAPPING', 'EPISODE_TOPIC_MAP', 'STREAMING_PICK_PREFERENCE']) {
      expect(ns).not.toContain(keep);
    }
    for (const n of ['ANILIST_FEED', 'ANIME_MEDIA_STABLE', 'KITSU_EPISODES_PAGE', 'JIKAN_FORUM_LIST']) {
      expect(ns).toContain(n);
    }
    expect(ns.length).toBe(responseCacheNamespaces().length);
    expect(Object.keys(POLICIES).every((k) => ns.includes(k) || !responseCacheNamespaces().includes(k))).toBe(true);
  });

  it('streaming/mapping clears streaming and id mappings only', async () => {
    await clearStreamingMappingCaches();
    const ns = mockClearBuckets.mock.calls[0][0] as string[];
    expect(ns).toEqual(expect.arrayContaining(['STREAMING_SERIES', 'SLUG_CACHE', 'PROVIDER_SHOW_MAP', 'KITSU_ID_MAP', 'ID_MAPPING']));
    expect(ns).not.toContain('ANILIST_FEED');
    expect(ns).not.toContain('STREAMING_PICK_PREFERENCE');
  });

  it('everything clears with no bucket filter', async () => {
    await clearEverything();
    expect(mockClearBuckets).toHaveBeenCalledWith(undefined);
  });

  it('resetSourceState closes circuits and removes the persisted open state', async () => {
    markFailure('jikan', undefined, 'timeout');
    markFailure('jikan', undefined, 'timeout');
    expect(getSourceSnapshot('jikan').circuit).toBe('open');
    await AsyncStorage.setItem(CIRCUIT_CONFIG.persistKey, '{"jikan":{}}');
    await resetSourceState();
    expect(getSourceSnapshot('jikan').circuit).toBe('closed');
    expect(await AsyncStorage.getItem(CIRCUIT_CONFIG.persistKey)).toBeNull();
  });
});
