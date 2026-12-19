import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import * as cacheService from '@/cache/cacheService';
import { setTtlJitterEnabled } from '@/cache/policyEngine';
import { clearRefetchGuards } from '@/cache/query/refetchGuard';
import { resetSourceHealth } from '@/cache/source/sourceHealth';
import { subscribe } from '@/cache/query/subscribe';
import { loadTopicPage, topicPageKey, TOPIC_LAST_NS } from '../topicPages';
import { loadForumListPage } from '../forumList';
import { getEpisodeForumTopicId } from '../../episodeForumTopic';
import { isMalConfigError, MalConfigError } from '../../malClient';

const T0 = 1_800_000_000_000;
const MIN = 60_000;
const HOUR = 60 * MIN;
let nowMs = T0;
const flush = async () => {
  for (let i = 0; i < 15; i++) await new Promise((r) => setImmediate(r));
};

beforeEach(async () => {
  nowMs = T0;
  jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
  await AsyncStorage.clear();
  cacheService.resetCacheStateForTests();
  clearRefetchGuards();
  resetSourceHealth();
  setTtlJitterEnabled(false);
});
afterEach(() => jest.restoreAllMocks());

const post = (id: number, at: number) => ({
  id,
  number: id,
  created_at: new Date(at).toISOString(),
  created_by: { name: 'u' },
  body: 'x',
});
const topicResp = (posts: unknown[], next: string | null = null) => ({
  data: { title: 'T', posts },
  paging: next ? { next } : {},
});

describe('loadTopicPage', () => {
  it('surfaces a missing MAL client id as MalConfigError (not a generic failure)', async () => {
    const client = { getTopicDetails: jest.fn(async () => { throw new MalConfigError(); }), getByUrl: jest.fn() } as any;
    const err = await loadTopicPage(7, undefined, { client }).catch((e) => e);
    expect(isMalConfigError(err)).toBe(true);
  });

  it('re-mount within soft TTL = 0 requests; stale = 1 background request that notifies', async () => {
    const getTopicDetails = jest.fn(async () => topicResp([post(1, T0 - 10 * HOUR)]));
    const client = { getTopicDetails, getByUrl: jest.fn() } as any;

    const first = await loadTopicPage(7, undefined, { client });
    expect(first.page.posts).toHaveLength(1);
    expect(getTopicDetails).toHaveBeenCalledTimes(1);

    // newest post 10h old -> soft TTL 1h. Re-mount at +30min: no request.
    nowMs += 30 * MIN;
    const again = await loadTopicPage(7, undefined, { client });
    expect(again.page.posts).toHaveLength(1);
    expect(getTopicDetails).toHaveBeenCalledTimes(1);

    // Past the 6 h minimum soft TTL: stale data now, exactly one background request, subscriber gets new posts.
    nowMs += 6 * HOUR;
    getTopicDetails.mockImplementation(async () =>
      topicResp([post(1, T0 - 10 * HOUR), post(2, nowMs - MIN)])
    );
    const updates: number[] = [];
    subscribe<{ posts: unknown[] }>(TOPIC_LAST_NS, topicPageKey(7), (d) => updates.push(d.posts.length));
    const stale = await loadTopicPage(7, undefined, { client });
    expect(stale.page.posts).toHaveLength(1);
    expect(stale.revalidating).toBe(true);
    await flush();
    expect(getTopicDetails).toHaveBeenCalledTimes(2);
    expect(updates).toEqual([2]);
  });

  it('non-last pages go to the long-lived page namespace', async () => {
    const next = 'https://api.myanimelist.net/v2/forum/topic/7?offset=25';
    const getTopicDetails = jest.fn(async () => topicResp([post(1, T0)], next));
    const client = { getTopicDetails, getByUrl: jest.fn() } as any;
    await loadTopicPage(7, undefined, { client });
    await flush();
    nowMs += 3 * 24 * HOUR; // far beyond any last-page TTL, inside 7d
    const r = await loadTopicPage(7, undefined, { client });
    expect(r.namespace).toBe('MAL_FORUM_TOPIC_PAGE');
    expect(r.revalidating).toBe(false);
    expect(getTopicDetails).toHaveBeenCalledTimes(1);
  });
});

describe('loadForumListPage', () => {
  const rowHtml = (id: number, title: string) =>
    `<tr id="topicRow${id}" data-topic-id="${id}"><td class="forum_boardrow1 "><a href="/forum/?topicid=${id}" >${title}</a><br>` +
    `<span class="forum_postusername"><a href="/profile/u">u</a></span> - <span class="lightLink">Oct 11, 2009</span></td>` +
    `<td align="center" width="75" class="forum_boardrow2">4</td><td>by <a href="/profile/v">v</a> <a href="/forum/?topicid=${id}&goto=lastpost">&raquo;&raquo;</a><br>5 hours ago</td></tr>`;
  const page = (n: number, start = 1) =>
    `<table class="forum_boardrow1">${Array.from({ length: n }, (_, i) => rowHtml(start + i, `Foo Episode ${start + i} Discussion`)).join('')}</table>`;

  it('scopes the request to the anime id, paginates by offset, and reports hasMore', async () => {
    const req = jest.spyOn(axios, 'request').mockImplementation(async (cfg: any) => {
      return { status: 200, data: cfg.params?.show ? page(2, 51) : page(50), headers: {} } as any;
    });
    const a = await loadForumListPage(223, 'episode', 1, {});
    expect(a.list).toHaveLength(50);
    expect(a.hasMore).toBe(true);
    expect(a.list[0].title).toBe('Foo Episode 1 Discussion');
    expect((req.mock.calls[0][0] as any).params).toEqual({ animeid: 223, topic: 'episode' });
    const b = await loadForumListPage(223, 'episode', 2, {});
    expect((req.mock.calls[1][0] as any).params).toEqual({ animeid: 223, topic: 'episode', show: 50 });
    expect(b.hasMore).toBe(false);
  });

  it('serves a repeat load from cache (no request inside the soft TTL)', async () => {
    const req = jest.spyOn(axios, 'request').mockResolvedValue({ status: 200, data: page(3), headers: {} } as any);
    await loadForumListPage(5, 'all', 1, {});
    nowMs += 5 * MIN;
    await loadForumListPage(5, 'all', 1, {});
    expect(req).toHaveBeenCalledTimes(1);
  });

  it('falls back to Jikan (page 1 only) when MAL is unreachable', async () => {
    jest.spyOn(axios, 'request').mockImplementation(async (cfg: any) => {
      if (String(cfg.url).includes('jikan')) {
        return { status: 200, data: { data: [{ mal_id: 9, title: 't', date: 'd', comments: 1 }] }, headers: {} } as any;
      }
      throw Object.assign(new Error('timeout'), { code: 'ECONNABORTED' });
    });
    const r = await loadForumListPage(5, 'all', 1, {});
    expect(r.fromFallback).toBe(true);
    expect(r.list[0].mal_id).toBe(9);
    expect(r.hasMore).toBe(false);
  });

  it('throws (so the UI can offer Retry) when MAL and Jikan both fail', async () => {
    jest.spyOn(axios, 'request').mockRejectedValue(Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }));
    await expect(loadForumListPage(5, 'all', 1, {})).rejects.toBeTruthy();
  });
});

describe('getEpisodeForumTopicId', () => {
  const html = (n: number, topic: number) =>
    `<tr class="episode-list-data"><td class="episode-number">${n}</td><a href="/forum/?topicid=${topic}"></a></tr>`;

  it('negative-caches an episode missing from the map instead of refetching', async () => {
    const req = jest.spyOn(axios, 'request').mockImplementation(
      async () => ({ status: 200, data: html(1, 111), headers: {} }) as any
    );
    expect(await getEpisodeForumTopicId(42, 1)).toBe(111);
    expect(req).toHaveBeenCalledTimes(1);
    expect(await getEpisodeForumTopicId(42, 2)).toBeNull();
    expect(req).toHaveBeenCalledTimes(2);
    expect(await getEpisodeForumTopicId(42, 2)).toBeNull();
    expect(req).toHaveBeenCalledTimes(2); // backed off
    nowMs += 2 * HOUR;
    await getEpisodeForumTopicId(42, 2);
    expect(req).toHaveBeenCalledTimes(3);
  });

  it('does not fetch while the episode has not aired', async () => {
    const req = jest.spyOn(axios, 'request').mockResolvedValue({ status: 200, data: '', headers: {} } as any);
    expect(await getEpisodeForumTopicId(43, 5, (nowMs + 2 * HOUR) / 1000)).toBeNull();
    expect(req).not.toHaveBeenCalled();
  });
});
