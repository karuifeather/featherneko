import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchVaultDetail, fetchVaultPool } from '../queries';
import { specKey } from '../discover/filters';
import { vaultCached, vaultKey, invalidateVaultKey } from '../memCache';
import type { VaultCard, VaultDetail, VaultPoolSpec } from '../types';

export type VaultPage = { cards: VaultCard[]; hasNextPage: boolean };

/** Cached (in-memory, `vault:` namespace) pool page. */
export function fetchPoolCached(spec: VaultPoolSpec, ttlMs?: number): Promise<VaultPage> {
  return vaultCached(vaultKey('pool', specKey(spec)), () => fetchVaultPool(spec), ttlMs);
}

export function useVaultPool(spec: VaultPoolSpec | null) {
  const key = spec ? specKey(spec) : null;
  const [state, setState] = useState<{ cards: VaultCard[]; loading: boolean; error: boolean }>({
    cards: [],
    loading: !!spec,
    error: false,
  });
  const [nonce, setNonce] = useState(0);
  const specRef = useRef(spec);
  specRef.current = spec;

  useEffect(() => {
    const s = specRef.current;
    if (!s) return;
    let alive = true;
    setState((p) => ({ ...p, loading: true, error: false }));
    fetchPoolCached(s)
      .then((r) => alive && setState({ cards: r.cards, loading: false, error: false }))
      .catch(() => alive && setState((p) => ({ ...p, loading: false, error: true })));
    return () => {
      alive = false;
    };
  }, [key, nonce]);

  const refetch = useCallback(() => {
    if (specRef.current) invalidateVaultKey(vaultKey('pool', specKey(specRef.current)));
    setNonce((n) => n + 1);
  }, []);
  return { ...state, refetch };
}

/** Paginated list for a spec without `page`. Resets when the spec changes. */
export function useVaultInfinite(base: Omit<VaultPoolSpec, 'page'> | null) {
  const key = base ? specKey({ ...base, page: 0 }) : null;
  const baseRef = useRef(base);
  baseRef.current = base;
  const [items, setItems] = useState<VaultCard[]>([]);
  const [loading, setLoading] = useState(!!base);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const pageRef = useRef(1);
  const gen = useRef(0);
  const busy = useRef(false);

  const fetchPage = useCallback(async (page: number, myGen: number, refresh = false) => {
    const b = baseRef.current;
    if (!b) return;
    busy.current = true;
    const spec = { ...b, page };
    if (refresh) invalidateVaultKey(vaultKey('pool', specKey(spec)));
    try {
      const r = await fetchPoolCached(spec);
      if (gen.current !== myGen) return;
      setItems((prev) => {
        const seen = new Set(prev.map((c) => c.anilistId));
        return [...(page === 1 ? [] : prev), ...r.cards.filter((c) => page === 1 || !seen.has(c.anilistId))];
      });
      setHasMore(r.hasNextPage);
      pageRef.current = page;
      setError(false);
    } catch {
      if (gen.current === myGen) setError(true);
    } finally {
      if (gen.current === myGen) {
        busy.current = false;
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  useEffect(() => {
    gen.current++;
    busy.current = false;
    setItems([]);
    setHasMore(true);
    setError(false);
    pageRef.current = 1;
    if (!baseRef.current) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void fetchPage(1, gen.current);
  }, [key, fetchPage]);

  const loadMore = useCallback(() => {
    if (busy.current || !hasMore || error || !baseRef.current) return;
    setLoadingMore(true);
    void fetchPage(pageRef.current + 1, gen.current);
  }, [hasMore, error, fetchPage]);

  const refresh = useCallback(() => {
    gen.current++;
    busy.current = false;
    setLoading(true);
    setError(false);
    void fetchPage(1, gen.current, true);
  }, [fetchPage]);

  const retry = useCallback(() => {
    setError(false);
    if (items.length === 0) refresh();
    else loadMore();
  }, [items.length, refresh, loadMore]);

  return { items, loading, loadingMore, error, hasMore, loadMore, refresh, retry };
}

export function useVaultDetail(id: number) {
  const [state, setState] = useState<{ detail: VaultDetail | null; loading: boolean; error: boolean }>({
    detail: null,
    loading: true,
    error: false,
  });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!Number.isInteger(id) || id < 1) {
      setState({ detail: null, loading: false, error: false });
      return;
    }
    let alive = true;
    setState((p) => ({ ...p, loading: true, error: false }));
    vaultCached(vaultKey('detail', id), () => fetchVaultDetail(id), 10 * 60 * 1000)
      .then((d) => alive && setState({ detail: d, loading: false, error: false }))
      .catch(() => {
        invalidateVaultKey(vaultKey('detail', id));
        if (alive) setState({ detail: null, loading: false, error: true });
      });
    return () => {
      alive = false;
    };
  }, [id, nonce]);
  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, retry };
}

/** Most frequent tags among the top-N catalogue titles (memoized in the vault memCache). */
export function useVaultPopularTags(limit = 14, sample = 50): { tags: string[]; loading: boolean } {
  const [tags, setTags] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    vaultCached(vaultKey('popular-tags', sample, limit), async () => {
      const { popularTagsFromCards } = await import('../discover/taxonomy');
      const r = await fetchPoolCached({ page: 1, perPage: sample, sort: 'POPULARITY_DESC' }, 30 * 60 * 1000);
      return popularTagsFromCards(r.cards, limit);
    }, 30 * 60 * 1000)
      .then((t) => alive && setTags(t))
      .catch(() => {})
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [limit, sample]);
  return { tags, loading };
}
