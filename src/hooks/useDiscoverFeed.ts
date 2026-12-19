import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { prefetchImageUrls } from '@/utils/imageCache';
import { useDispatch, useSelector } from 'react-redux';
import type { RootState } from '@/state/store';
import {
  markSeedsUsed,
  recordAction,
  recordImpressions,
  resetSkips,
  setCursor,
  undoAction,
  type ActionPayload,
} from '@/state/tasteSlice';
import { titleFields } from '@/utils/displayTitle';
import { addToWatchlist, removeFromWatchlist } from '@/state/watchlistSlice';
import { FeedEngine, type EngineInput } from '@/discover/feedEngine';
import { mulberry32 } from '@/discover/rng';
import { combineProfile, profileStrength, SIGNAL_DELTA, updateSession } from '@/discover/profile';
import { tasteParts } from '@/discover/tasteSummary';
import { featureSet, reasonFor } from '@/discover/ranker';
import { useImplicitTaste } from '@/hooks/useImplicitTaste';
import type { ActionKind, Candidate, FeedMode, Reason, Vec } from '@/discover/types';

const BATCH = 12;
const REFILL_AT = 8; // cards left before we prefetch the next batch
const LOCKED_AHEAD = 2; // current + next 2 never reshuffle (covers stay put under the finger)
const SEEN_DWELL_MS = 1500;
const FLUSH_EVERY = 5;

export type FeedStatus = 'loading' | 'ready' | 'error' | 'end';
/** State of the background refill of the queue (drives the trailing loading / retry card). */
export type MoreState = 'idle' | 'loading' | 'error';

export interface FeedItem {
  cand: Candidate;
  reason: Reason;
}

export interface UndoState {
  payload: ActionPayload;
  label: string;
  /** Shown in the toast so a delayed Undo is never ambiguous (the feed may have moved on). */
  title: string;
  /** Both-language title source for the toast (re-resolved with the title setting). */
  titles?: { title?: string; titleEnglish?: string; titleRomaji?: string };
  /** True when the feed itself added the show to the watchlist (so undo removes it). */
  addedToWatchlist?: boolean;
  canLove?: boolean;
}

const LIKE_DEBOUNCE_MS = 700;

function payloadFor(c: Candidate, kind: ActionKind): ActionPayload {
  return {
    malId: c.card.malId,
    kind,
    genres: c.card.genres,
    tags: c.card.tags.map((t) => [t.name, t.rank] as [string, number]),
    now: Date.now(),
  };
}

export function useDiscoverFeed() {
  const dispatch = useDispatch();
  const taste = useSelector((s: RootState) => s.taste);
  const mature = useSelector((s: RootState) => s.settings?.matureContent === true);
  const watchlist = useSelector((s: RootState) => s.watchlist?.items);
  const hiddenIds = useMemo(
    () => new Set((watchlist ?? []).filter((i) => i.hidden).map((i) => i.malId)),
    [watchlist]
  );
  const hiddenRef = useRef(hiddenIds);
  hiddenRef.current = hiddenIds;
  const implicit = useImplicitTaste(mature);
  const likedIds = useMemo(
    () => new Set(Object.entries(taste.events).filter(([, e]) => e.k === 'like').map(([id]) => Number(id))),
    [taste.events]
  );
  const likedRef = useRef(likedIds);
  likedRef.current = likedIds;
  // Shows the user already has in the library: never recommended, even if queued before they were added.
  useEffect(() => {
    if (implicit.ownedIds.size === 0) return;
    setQueue((cur) => {
      // Keep the card on screen and anything before it so indices (and the visible card) stay put.
      const keep = (it: FeedItem, idx: number) =>
        idx <= indexRef.current || !implicit.ownedIds.has(it.cand.card.malId);
      const next = cur.filter(keep);
      return next.length === cur.length ? cur : next;
    });
  }, [implicit.ownedIds]);

  const [mode, setMode] = useState<FeedMode>('foryou');
  const [queue, setQueue] = useState<FeedItem[]>([]);
  const [status, setStatus] = useState<FeedStatus>('loading');
  const [undo, setUndoState] = useState<UndoState | null>(null);
  const setUndo = useCallback((u: UndoState | null) => {
    undoRef.current = u;
    setUndoState(u);
  }, []);
  const [rerankTick, setRerankTick] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [moreState, setMoreState] = useState<MoreState>('idle');
  const flushRef = useRef<() => void>(() => {});
  const moreStateRef = useRef<MoreState>('idle');
  const undoRef = useRef<UndoState | null>(null);
  const indexRef = useRef(0);
  const lastLikePress = useRef<Record<number, number>>({});
  const queueRef = useRef<FeedItem[]>([]);
  queueRef.current = queue;
  const sessionRef = useRef<Vec>({});
  const generation = useRef(0);
  const loadingMore = useRef(false);

  // ---- engine input, rebuilt each render and read through a ref ----
  const input: EngineInput = useMemo(() => {
    // Shared with the "Your taste" screen (summarizeTaste) so both show the same profile.
    const { explicit, positives } = tasteParts(taste);
    const likedIds = Object.entries(taste.events)
      .filter(([, e]) => e.k === 'like' && (mature || !e.g.includes('Ecchi')))
      .sort((a, b) => b[1].at - a[1].at)
      .map(([id]) => Number(id));
    const seedIds = [...new Set([...likedIds, ...implicit.seedIds])];
    const nopeSets = Object.values(taste.events)
      .filter((e) => e.k === 'nope')
      .sort((a, b) => b.at - a.at)
      .slice(0, 20)
      .map((e) =>
        featureSet({
          card: { genres: e.g, tags: e.t.map(([name, rank]) => ({ name, rank })) } as Candidate['card'],
          source: 'taste',
        })
      );
    return {
      mode,
      mature,
      profile: combineProfile({
        implicit: implicit.vec,
        explicit,
        seedGenres: taste.seedGenres,
        session: sessionRef.current,
      }),
      strength: profileStrength(positives, implicit.count),
      seeds: seedIds.map((malId) => ({ malId, title: '' })),
      seedGenres: taste.seedGenres,
      nopeSets,
      filter: {
        mature,
        owned: implicit.ownedIds,
        started: implicit.startedIds,
        nope: new Set(taste.nope),
        seen: new Set(taste.seen),
        skippedAt: taste.skippedAt,
        now: Date.now(),
      },
    };
    // sessionRef is read lazily; rerankTick forces a rebuild after in-session actions.
  }, [taste, mature, implicit, mode, rerankTick]);
  const inputRef = useRef(input);
  inputRef.current = input;

  const engine = useRef<FeedEngine | undefined>(undefined);
  if (!engine.current) {
    engine.current = new FeedEngine({
      rng: mulberry32((Date.now() ^ 0x9e3779b9) >>> 0),
      cursors: taste.cursors,
      seedUsedAt: taste.seedUsedAt,
      onCursor: (key, page) => dispatch(setCursor({ key, page })),
      onSeedUsed: (ids) => dispatch(markSeedsUsed({ ids, now: Date.now() })),
    });
  }

  const toItems = useCallback(
    (cands: Candidate[]): FeedItem[] =>
      cands.map((cand) => {
        // Never name a hidden (private) title in a "Because you liked X" label.
        const privateSeed = cand.seedMalId != null && hiddenRef.current.has(cand.seedMalId);
        let reason: Reason = privateSeed
          ? { kind: 'genre', label: 'Based on your taste' }
          : reasonFor(cand, inputRef.current.mode);
        // Only explicit likes say "liked"; library seeds (watchlist/history) say "saved".
        if (reason.kind === 'seed' && cand.seedMalId != null && !likedRef.current.has(cand.seedMalId)) {
          reason = {
            kind: 'seed',
            label: `Because you saved ${cand.seedTitle}`,
            seedPrefix: 'Because you saved ',
            seed: reason.seed,
          };
        }
        return { cand, reason };
      }),
    []
  );

  // ---- initial / reset load ----
  // Wait for the library backfill so existing users don't see a picker flash before it resolves.
  // Both latch: once the feed has been shown, library changes (e.g. adding to the watchlist from
  // details) must never swap the list for a spinner/picker, which would remount it at the top.
  const settledRef = useRef(false);
  const readyRef = useRef(false);
  if (implicit.loaded || taste.pickerDone || taste.seedGenres.length > 0) settledRef.current = true;
  if (taste.pickerDone || implicit.count > 0 || taste.seedGenres.length > 0) readyRef.current = true;
  const settled = settledRef.current;
  const ready = readyRef.current;
  const bootKey = `${mode}|${mature}|${ready}|${reloadKey}|${taste.seedGenres.join(',')}`;
  useEffect(() => {
    if (!ready) return;
    flushRef.current();
    const gen = ++generation.current;
    const eng = engine.current!;
    eng.reset();
    sessionRef.current = {};
    indexRef.current = 0;
    setQueue([]);
    setStatus('loading');
    (async () => {
      try {
        await eng.load(inputRef.current, false);
        if (gen !== generation.current) return;
        let first = eng.take(BATCH, inputRef.current, []);
        // Empty first batch: give the relaxation ladder a few passes before declaring the end.
        for (let i = 0; first.length === 0 && !eng.exhausted && i < 3; i++) {
          await eng.load(inputRef.current, false);
          if (gen !== generation.current) return;
          first = eng.take(BATCH, inputRef.current, []);
        }
        setQueue(toItems(first));
        setStatus(first.length > 0 ? 'ready' : eng.exhausted ? 'end' : 'error');
      } catch {
        if (gen === generation.current) setStatus('error');
      }
    })();
    // ready/mode/mature changes rebuild the feed; profile changes only re-rank the tail.
  }, [bootKey]);

  const refill = useCallback(async () => {
    if (loadingMore.current) return;
    loadingMore.current = true;
    const gen = generation.current;
    setMoreState('loading');
    try {
      const eng = engine.current!;
      await eng.load(inputRef.current, true);
      if (gen !== generation.current) return;
      const q = queueRef.current;
      const more = eng.take(BATCH, inputRef.current, q.slice(-4).map((i) => i.cand));
      if (more.length > 0) {
        setQueue((cur) => [...cur, ...toItems(more)]);
        setMoreState('idle');
      } else if (eng.exhausted) {
        setStatus('end');
        setMoreState('idle');
      } else {
        // Nothing usable came back (offline / rate limited): surface it so the user can retry.
        setMoreState('error');
      }
    } catch {
      setMoreState('error');
    } finally {
      loadingMore.current = false;
    }
  }, [toItems]);

  // Retry automatically when the app comes back to the foreground after a failed refill.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active' && moreStateRef.current === 'error') void refill();
    });
    return () => sub.remove();
  }, [refill]);

  // ---- impressions ----
  const shownAt = useRef<{ idx: number; at: number } | null>(null);
  const acted = useRef<Set<number>>(new Set());
  const bufSeen = useRef<number[]>([]);
  const bufSkipped = useRef<Array<{ malId: number; genres: string[]; tags: [string, number][] }>>([]);

  moreStateRef.current = moreState;
  const flush = useCallback(() => {
    if (bufSeen.current.length === 0 && bufSkipped.current.length === 0) return;
    dispatch(recordImpressions({ seen: bufSeen.current, skipped: bufSkipped.current, now: Date.now() }));
    bufSeen.current = [];
    bufSkipped.current = [];
  }, [dispatch]);
  flushRef.current = flush;

  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'active') flush();
    });
    return () => {
      sub.remove();
      flush();
    };
  }, [flush]);

  /** Call when the visible card changes. */
  const onIndexChange = useCallback(
    (idx: number) => {
      const now = Date.now();
      const prev = shownAt.current;
      if (prev && prev.idx !== idx) {
        const item = queueRef.current[prev.idx];
        if (item && !acted.current.has(item.cand.card.malId)) {
          const id = item.cand.card.malId;
          if (now - prev.at >= SEEN_DWELL_MS) bufSeen.current.push(id);
          else {
            const p = payloadFor(item.cand, 'skip');
            bufSkipped.current.push({ malId: id, genres: p.genres, tags: p.tags });
          }
          if (bufSeen.current.length + bufSkipped.current.length >= FLUSH_EVERY) flush();
        }
      }
      shownAt.current = { idx, at: now };
      indexRef.current = idx;
      // Warm the next few covers so they don't pop in as a colour block.
      prefetchImageUrls(
        queueRef.current
          .slice(idx + 1, idx + 4)
          .map((it) => it.cand.card.cover)
          .filter((u): u is string => !!u)
      );
      if (queueRef.current.length - idx <= REFILL_AT) void refill();
    },
    [flush, refill]
  );

  // ---- re-rank the unlocked tail after in-session actions ----
  useEffect(() => {
    if (rerankTick === 0) return;
    const eng = engine.current!;
    const q = queueRef.current;
    const keep = indexRef.current + 1 + LOCKED_AHEAD;
    if (q.length <= keep) return;
    const tail = q.slice(keep).map((i) => i.cand);
    eng.restore(tail);
    const next = eng.take(tail.length, inputRef.current, q.slice(Math.max(0, keep - 4), keep).map((i) => i.cand));
    setQueue([...q.slice(0, keep), ...toItems(next)]);
  }, [rerankTick, toItems]);

  const adapt = useCallback((c: Candidate, delta: number) => {
    sessionRef.current = updateSession(sessionRef.current, c.card, delta);
    setRerankTick((t) => t + 1);
  }, []);

  /**
   * Fully reverse an action: store weights, the in-session vector, and (for a like) the
   * "Because you liked X" cards that the like pulled into the queue and pools.
   */
  const revert = useCallback(
    (payload: ActionPayload) => {
      dispatch(undoAction(payload));
      acted.current.delete(payload.malId);
      const card = {
        genres: payload.genres,
        tags: payload.tags.map(([name, rank]) => ({ name, rank })),
      };
      sessionRef.current = updateSession(sessionRef.current, card, -SIGNAL_DELTA[payload.kind]);
      if (payload.kind === 'like') {
        engine.current!.dropSeed(payload.malId);
        const keep = indexRef.current + 1 + LOCKED_AHEAD;
        setQueue((cur) => [
          ...cur.slice(0, keep),
          ...cur.slice(keep).filter((i) => i.cand.seedMalId !== payload.malId),
        ]);
      }
      setRerankTick((t) => t + 1);
    },
    [dispatch]
  );

  // ---- actions ----
  const act = useCallback(
    (kind: ActionKind, c: Candidate): { advance: boolean } => {
      const id = c.card.malId;
      if (kind === 'like') {
        // A double-tap must not like then immediately un-like (and must not double-apply weights
        // from a stale closure): ignore repeat Like presses within the debounce window.
        const last = lastLikePress.current[id] ?? 0;
        const t = Date.now();
        lastLikePress.current[id] = t;
        if (t - last < LIKE_DEBOUNCE_MS) return { advance: false };
      }
      acted.current.add(id);
      const payload = payloadFor(c, kind);
      if (kind === 'watchlist') {
        const inList = (watchlist ?? []).some((i) => i.malId === id);
        if (inList) {
          dispatch(removeFromWatchlist(id));
          setUndo(null);
          return { advance: false };
        }
        dispatch(
          addToWatchlist({
            malId: id,
            anilistId: c.card.anilistId,
            ...titleFields(c.card),
            coverImage: c.card.cover,
            addedAt: Date.now(),
          })
        );
        dispatch(recordAction(payload));
        adapt(c, SIGNAL_DELTA.watchlist);
        setUndo({ payload, title: c.card.title, titles: c.card, label: 'Added to watchlist', addedToWatchlist: true });
        return { advance: false };
      }
      if (kind === 'like' && taste.events[String(id)]?.k === 'like') {
        // Tapping Like on an already-liked card toggles it off.
        revert(payload);
        setUndo(null);
        return { advance: false };
      }
      dispatch(recordAction(payload));
      adapt(c, SIGNAL_DELTA[kind]);
      if (kind === 'like') {
        // A fresh like becomes the next seed so "Because you liked X" shows up within a few cards.
        engine.current!.prioritizeSeed(id);
        void engine.current!.load(
          { ...inputRef.current, seeds: [{ malId: id, title: c.card.title }, ...inputRef.current.seeds] },
          true,
          { forceRec: true }
        ).then(() => setRerankTick((t) => t + 1));
        setUndo({ payload, title: c.card.title, titles: c.card, label: 'Liked' });
        return { advance: false };
      }
      if (kind === 'watched') {
        setUndo({ payload, title: c.card.title, titles: c.card, label: 'Watched', canLove: true });
        return { advance: true };
      }
      if (kind === 'nope') {
        setUndo({ payload, title: c.card.title, titles: c.card, label: 'Not interested' });
        return { advance: true };
      }
      return { advance: false };
    },
    [adapt, dispatch, revert, setUndo, watchlist, taste.events]
  );

  const upgradeToLoved = useCallback(
    (c: Candidate) => {
      dispatch(recordAction(payloadFor(c, 'loved')));
      adapt(c, SIGNAL_DELTA.loved);
      setUndo(null);
    },
    [adapt, dispatch, setUndo]
  );

  const open = useCallback(
    (c: Candidate) => {
      acted.current.add(c.card.malId);
      dispatch(recordAction(payloadFor(c, 'open')));
    },
    [dispatch]
  );

  /** Returns the malId that was restored so the screen can scroll back to it. */
  const undoLast = useCallback((): number | null => {
    const u = undoRef.current;
    if (!u) return null;
    revert(u.payload);
    if (u.addedToWatchlist) dispatch(removeFromWatchlist(u.payload.malId));
    setUndo(null);
    return u.payload.malId;
  }, [dispatch, revert, setUndo]);

  const dismissUndo = useCallback(() => setUndo(null), [setUndo]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  /** "Reset skips" on the end card: forget seen/skipped lists, then rebuild the feed. */
  const resetSkipList = useCallback(() => {
    dispatch(resetSkips());
    reload();
  }, [dispatch, reload]);

  return {
    mode,
    setMode,
    queue,
    status,
    undo,
    act,
    open,
    upgradeToLoved,
    undoLast,
    dismissUndo,
    onIndexChange,
    resetSkipList,
    needsPicker: settled && !ready,
    resolving: !settled,
    mature,
    retry: reload,
    moreState,
    loadMore: refill,
  };
}
