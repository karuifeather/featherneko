import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { mulberry32 } from '@/discover/rng';
import type { RootState } from '@/state/store';
import {
  addToVaultWatchlist,
  dismissVaultTitle,
  likeVaultTitle,
  removeFromVaultWatchlist,
  undismissVaultTitle,
  unlikeVaultTitle,
} from '@/state/vaultSlice';
import {
  VaultFeedEngine,
  buildProfile,
  profileStrength,
  reasonFor,
  rerankQueue,
  type EngineInput,
  type VaultFeedItem,
  type VaultFeedMode,
} from '../discover/engine';
import { fetchPoolCached } from './hooks';
import type { VaultCard } from '../types';

export type VaultFeedStatus = 'loading' | 'ready' | 'end' | 'error';
export type VaultAction = 'like' | 'watchlist' | 'watched' | 'nope';

const BATCH = 6;

/** Vault-only feed. Reads/writes ONLY state.vault; never touches the main taste slice. */
export function useVaultFeed() {
  const dispatch = useDispatch();
  const vault = useSelector((s: RootState) => s.vault);
  const [mode, setModeState] = useState<VaultFeedMode>('foryou');
  const [queue, setQueue] = useState<VaultFeedItem[]>([]);
  const [status, setStatus] = useState<VaultFeedStatus>('loading');
  const [moreState, setMoreState] = useState<'idle' | 'loading' | 'error'>('idle');
  const engine = useRef<VaultFeedEngine | undefined>(undefined);
  if (!engine.current) engine.current = new VaultFeedEngine(fetchPoolCached, mulberry32(Date.now()));
  const gen = useRef(0);
  const indexRef = useRef(0);
  const queueRef = useRef<VaultFeedItem[]>([]);
  queueRef.current = queue;
  const busy = useRef(false);

  const input: EngineInput = useMemo(
    () => ({
      mode,
      profile: buildProfile(vault?.likes ?? []),
      strength: profileStrength(vault?.likes.length ?? 0),
      exclusions: {
        dismissed: new Set(vault?.dismissed ?? []),
        liked: new Set<number>(),
        seen: new Set([
          ...(vault?.watchlist ?? []).filter((w) => w.status === 'completed').map((w) => w.anilistId),
          ...(vault?.history ?? []).map((h) => h.anilistId),
        ]),
      },
    }),
    [mode, vault?.likes, vault?.dismissed, vault?.watchlist, vault?.history]
  );
  const inputRef = useRef(input);
  inputRef.current = input;

  const fill = useCallback(async (initial: boolean) => {
    const eng = engine.current!;
    if (busy.current) return;
    busy.current = true;
    const myGen = gen.current;
    if (!initial) setMoreState('loading');
    try {
      if (eng.size() < BATCH) await eng.load(inputRef.current);
      if (gen.current !== myGen) return;
      let taken = eng.take(BATCH, inputRef.current);
      if (taken.length === 0 && !eng.exhausted && !eng.failed) {
        await eng.load(inputRef.current);
        if (gen.current !== myGen) return;
        taken = eng.take(BATCH, inputRef.current);
      }
      if (gen.current !== myGen) return;
      const items = taken.map((cand) => ({ cand, reason: reasonFor(cand) }));
      setQueue((q) => {
        const seen = new Set(q.map((i) => i.cand.card.anilistId));
        return [...q, ...items.filter((i) => !seen.has(i.cand.card.anilistId))];
      });
      if (items.length === 0) {
        if (eng.failed) {
          if (initial && queueRef.current.length === 0) setStatus('error');
          setMoreState('error');
        } else {
          setStatus(queueRef.current.length === 0 ? 'end' : 'end');
          setMoreState('idle');
        }
      } else {
        setStatus('ready');
        setMoreState('idle');
      }
    } catch {
      if (gen.current === myGen) {
        if (queueRef.current.length === 0) setStatus('error');
        setMoreState('error');
      }
    } finally {
      if (gen.current === myGen) busy.current = false;
    }
  }, []);

  const restart = useCallback(() => {
    gen.current++;
    busy.current = false;
    engine.current!.reset();
    indexRef.current = 0;
    setQueue([]);
    setStatus('loading');
    setMoreState('idle');
    void fill(true);
  }, [fill]);

  useEffect(() => {
    restart();
    // Restart only when the mode changes; likes feed in through inputRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // After likes change, cheaply re-sort only the not-yet-shown cards (current and earlier stay put).
  const likesRef = useRef(vault?.likes);
  useEffect(() => {
    if (likesRef.current === vault?.likes) return;
    likesRef.current = vault?.likes;
    const profile = buildProfile(vault?.likes ?? []);
    setQueue((q) => rerankQueue(q, indexRef.current, profile));
  }, [vault?.likes]);

  const setMode = useCallback((m: VaultFeedMode) => setModeState(m), []);
  const onIndexChange = useCallback((i: number) => {
    indexRef.current = i;
    if (queueRef.current.length - i <= 3 && status !== 'end') void fill(false);
  }, [fill, status]);

  const loadMore = useCallback(() => {
    if (status === 'ready') void fill(false);
  }, [fill, status]);

  const likedIds = useMemo(() => new Set((vault?.likes ?? []).map((l) => l.anilistId)), [vault?.likes]);
  const libraryIds = useMemo(() => new Set((vault?.watchlist ?? []).map((w) => w.anilistId)), [vault?.watchlist]);

  /** Returns true when the feed should advance to the next card. */
  const act = useCallback(
    (kind: VaultAction, card: VaultCard): boolean => {
      switch (kind) {
        case 'like': {
          if (likedIds.has(card.anilistId)) {
            dispatch(unlikeVaultTitle(card.anilistId));
            return false;
          }
          dispatch(likeVaultTitle({ anilistId: card.anilistId, genres: card.genres, tags: card.tags.slice(0, 6).map((t) => t.name) }));
          return false;
        }
        case 'watchlist':
          if (libraryIds.has(card.anilistId)) dispatch(removeFromVaultWatchlist(card.anilistId));
          else dispatch(addToVaultWatchlist({ anilistId: card.anilistId, title: card.title, cover: card.cover }));
          return false;
        case 'watched':
          dispatch(addToVaultWatchlist({ anilistId: card.anilistId, title: card.title, cover: card.cover, status: 'completed' }));
          return true;
        case 'nope':
          dispatch(dismissVaultTitle({ anilistId: card.anilistId, title: card.title, cover: card.cover }));
          return true;
      }
    },
    [dispatch, likedIds, libraryIds]
  );

  const undismiss = useCallback((id: number) => dispatch(undismissVaultTitle(id)), [dispatch]);

  return {
    undismiss,
    mode, setMode, queue, status, moreState, act, onIndexChange, loadMore, retry: restart,
    likedIds, libraryIds,
    end: status === 'end',
  };
}
