/**
 * useCachedQuery: instant cached render, background update via subscribe, key change,
 * unmount, and the forced-refetch guard.
 */

import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as cacheService from '../cacheService';
import { setTtlJitterEnabled } from '../policyEngine';
import { useCachedQuery, type UseCachedQueryResult } from '../query/useCachedQuery';
import { clearRefetchGuards } from '../query/refetchGuard';
import { resetSourceHealth } from '../source/sourceHealth';
import type { QueryFetcher } from '../query/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const T0 = 1_800_000_000_000;
const MIN = 60 * 1000;
let nowMs = T0;

const tick = async (n = 10) => {
  for (let i = 0; i < n; i++) {
    await act(async () => {
      await new Promise((r) => setImmediate(r));
    });
  }
};

type Probe<T> = { current: UseCachedQueryResult<T> | null; renders: Array<UseCachedQueryResult<T>> };

function Harness<T>(props: {
  ns: string;
  k: string | null;
  fetcher: QueryFetcher<T>;
  probe: Probe<T>;
}) {
  const r = useCachedQuery<T>(props.ns, props.k, props.fetcher);
  props.probe.current = r;
  props.probe.renders.push(r);
  return null;
}

function mount<T>(ns: string, k: string | null, fetcher: QueryFetcher<T>) {
  const probe: Probe<T> = { current: null, renders: [] };
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(<Harness ns={ns} k={k} fetcher={fetcher} probe={probe} />);
  });
  const update = (nk: string | null, nf: QueryFetcher<T> = fetcher) =>
    act(() => {
      renderer.update(<Harness ns={ns} k={nk} fetcher={nf} probe={probe} />);
    });
  return { probe, renderer, update };
}

beforeEach(async () => {
  nowMs = T0;
  jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
  await AsyncStorage.clear();
  cacheService.resetCacheStateForTests();
  clearRefetchGuards();
  resetSourceHealth();
  setTtlJitterEnabled(false);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('useCachedQuery', () => {
  it('loads on miss, then renders cached data instantly on remount with 0 requests', async () => {
    const fetcher = jest.fn(async () => ({ v: 1 }));
    const a = mount('ANILIST_FEED', 'home', fetcher);
    expect(a.probe.current!.isLoading).toBe(true);
    await tick();
    expect(a.probe.current!.data).toEqual({ v: 1 });
    expect(a.probe.current!.status).toBe('fresh');
    act(() => a.renderer.unmount());

    const b = mount('ANILIST_FEED', 'home', fetcher);
    expect(b.probe.renders[0].data).toEqual({ v: 1 }); // first render, no loading flash
    expect(b.probe.renders[0].isLoading).toBe(false);
    await tick();
    expect(fetcher).toHaveBeenCalledTimes(1);
    act(() => b.renderer.unmount());
  });

  it('shows stale data then updates when background revalidation lands', async () => {
    await cacheService.set('ANILIST_FEED', 'home', { v: 1 });
    nowMs += 24 * 60 * MIN + MIN; // past ANILIST_FEED's 24 h soft TTL
    const fetcher = jest.fn(async () => ({ v: 2 }));
    const m = mount('ANILIST_FEED', 'home', fetcher);
    expect(m.probe.renders[0].data).toEqual({ v: 1 });
    await tick();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(m.probe.current!.data).toEqual({ v: 2 });
    expect(m.probe.current!.isRefreshing).toBe(false);
    act(() => m.renderer.unmount());
  });

  it('switches keys without leaking the old key result', async () => {
    let release!: () => void;
    const slow = jest.fn(
      () => new Promise<string>((r) => (release = () => r('old')))
    );
    const m = mount<string>('ANILIST_FEED', 'a', slow);
    await tick(2);
    const fast = jest.fn(async () => 'new');
    m.update('b', fast);
    await tick();
    release();
    await tick();
    expect(m.probe.current!.data).toBe('new');
    act(() => m.renderer.unmount());
  });

  it('refetch(true) forces at most once per 60 s', async () => {
    const fetcher = jest.fn(async () => ({ v: 1 }));
    const m = mount('ANILIST_FEED', 'home', fetcher);
    await tick();
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => {
      await m.probe.current!.refetch(true);
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    await act(async () => {
      await m.probe.current!.refetch(true);
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    nowMs += 61 * 1000;
    await act(async () => {
      await m.probe.current!.refetch(true);
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
    act(() => m.renderer.unmount());
  });

  it('disabled (null key) does nothing', async () => {
    const fetcher = jest.fn(async () => 1);
    const m = mount('ANILIST_FEED', null, fetcher);
    await tick();
    expect(fetcher).not.toHaveBeenCalled();
    expect(m.probe.current!.status).toBe('idle');
    act(() => m.renderer.unmount());
  });
});
