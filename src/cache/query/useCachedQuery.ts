/**
 * useCachedQuery: render cached data instantly, revalidate per policy, and update when a
 * background revalidation (from this or any other screen) stores changed data.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CacheContext, CacheStatus } from '../types';
import { peek } from '../cacheService';
import { cachedQueryResult } from './cachedQuery';
import { subscribe } from './subscribe';
import { tryAcquireForcedRefetch } from './refetchGuard';
import type { CachedQueryOptions, QueryFetcher } from './types';

export type QueryHookStatus = CacheStatus | 'miss' | 'idle' | 'loading' | 'error';

export interface UseCachedQueryOptions<T> extends Omit<CachedQueryOptions<T>, 'force'> {
  /** false = do nothing (e.g. while an id is unknown). Default true. */
  enabled?: boolean;
}

export interface UseCachedQueryResult<T> {
  data: T | null;
  status: QueryHookStatus;
  /** No data yet and a request is in flight. */
  isLoading: boolean;
  /** Showing data while a request (background or forced) is in flight. */
  isRefreshing: boolean;
  error: unknown;
  /**
   * Re-run the query. `force` bypasses freshness, but at most once per 60 s per key;
   * inside that window it behaves like a normal read. Resolves to the current data.
   */
  refetch: (force?: boolean) => Promise<T | null>;
}

interface State<T> {
  forKey: string | null;
  data: T | null;
  status: QueryHookStatus;
  isLoading: boolean;
  isRefreshing: boolean;
  error: unknown;
}

function initialState<T>(namespace: string, key: string | null, forKey: string | null): State<T> {
  if (forKey == null || key == null) {
    return { forKey, data: null, status: 'idle', isLoading: false, isRefreshing: false, error: null };
  }
  const p = peek<T>(namespace, key);
  if (p && p.data != null && p.status !== 'negative') {
    return { forKey, data: p.data, status: p.status, isLoading: false, isRefreshing: false, error: null };
  }
  return { forKey, data: null, status: 'loading', isLoading: true, isRefreshing: false, error: null };
}

export function useCachedQuery<T>(
  namespace: string,
  key: string | null | undefined,
  fetcher: QueryFetcher<T>,
  context?: CacheContext | null,
  opts?: UseCachedQueryOptions<T>
): UseCachedQueryResult<T> {
  const enabled = opts?.enabled !== false && key != null && key !== '';
  const k = enabled ? (key as string) : null;
  const forKey = k == null ? null : `${namespace}\u0000${k}`;

  // Latest-value refs: inline lambdas / objects must not retrigger the effect.
  const fetcherRef = useRef(fetcher);
  const contextRef = useRef(context);
  const optsRef = useRef(opts);
  fetcherRef.current = fetcher;
  contextRef.current = context;
  optsRef.current = opts;

  const [state, setState] = useState<State<T>>(() => initialState<T>(namespace, k, forKey));
  // On key change, show the new key's cached value in the same render (no flash of old data).
  const view = state.forKey === forKey ? state : initialState<T>(namespace, k, forKey);
  const viewRef = useRef(view);
  viewRef.current = view;

  /** Token of the active key; a run whose token is cancelled never writes state. */
  const tokenRef = useRef<{ forKey: string | null; cancelled: boolean }>({ forKey, cancelled: false });

  const run = useCallback(
    async (force: boolean, token: { forKey: string | null; cancelled: boolean }): Promise<T | null> => {
      if (k == null || token.forKey == null) return null;
      const apply = (fn: (s: State<T>) => State<T>) => {
        if (token.cancelled) return;
        setState((s) => fn(s.forKey === token.forKey ? s : initialState<T>(namespace, k, token.forKey)));
      };
      apply((s) => ({
        ...s,
        isLoading: s.data == null,
        isRefreshing: s.data != null && (force || s.status === 'stale' || s.status === 'expired'),
        status: s.data == null ? 'loading' : s.status,
      }));
      try {
        const r = await cachedQueryResult<T>(
          namespace,
          k,
          fetcherRef.current,
          contextRef.current,
          { ...optsRef.current, force }
        );
        apply((s) => ({
          forKey: token.forKey,
          data: r.status === 'negative' ? null : (r.data ?? s.data),
          status: r.status,
          isLoading: false,
          isRefreshing: r.revalidating,
          error: r.error ?? null,
        }));
        if (r.revalidation) {
          r.revalidation.then(() => apply((s) => ({ ...s, isRefreshing: false })));
        }
        return r.data;
      } catch (e) {
        apply((s) => ({
          ...s,
          status: s.data == null ? 'error' : s.status,
          isLoading: false,
          isRefreshing: false,
          error: e,
        }));
        return viewRef.current.data;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [forKey]
  );

  useEffect(() => {
    const token = { forKey, cancelled: false };
    tokenRef.current = token;
    if (forKey == null || k == null) {
      setState(initialState<T>(namespace, null, null));
      return () => {
        token.cancelled = true;
      };
    }
    setState((s) => (s.forKey === forKey ? s : initialState<T>(namespace, k, forKey)));
    const unsubscribe = subscribe<T>(namespace, k, (data, meta) => {
      if (token.cancelled) return;
      setState((s) => ({
        ...(s.forKey === forKey ? s : initialState<T>(namespace, k, forKey)),
        forKey,
        data,
        status: meta.immutable ? 'immutable' : 'fresh',
        isLoading: false,
        isRefreshing: false,
        error: null,
      }));
    });
    run(false, token).catch(() => {});
    return () => {
      token.cancelled = true;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forKey]);

  const refetch = useCallback(
    async (force = false): Promise<T | null> => {
      if (k == null) return null;
      const allowed = force ? tryAcquireForcedRefetch(namespace, k) : false;
      return run(allowed, tokenRef.current);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [forKey, run]
  );

  return {
    data: view.data,
    status: view.status,
    isLoading: view.isLoading,
    isRefreshing: view.isRefreshing,
    error: view.error,
    refetch,
  };
}
