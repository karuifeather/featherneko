import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import {
  applyDelta,
  decayFactor,
  decayWeights,
  SIGNAL_DELTA,
  TAGS_ONLY,
  type Weights,
} from '@/discover/profile';
import type { ActionKind } from '@/discover/types';

export const TASTE_SCHEMA_VERSION = 1;
export const EVENTS_CAP = 1500;
export const NOPE_CAP = 3000;
export const SEEN_CAP = 3000;
export const SKIPPED_CAP = 1500;
export const SEED_USED_CAP = 200;
export const CURSOR_CAP = 100;

export interface TasteEvent {
  k: ActionKind;
  at: number;
  g: string[];
  t: [string, number][];
}

export interface TasteState {
  schemaVersion: number;
  seedGenres: string[];
  pickerDone: boolean;
  /** Explicit-only affinities, clamped [-5, 10]. Implicit signal is derived at rank time. */
  genreW: Weights;
  tagW: Weights;
  lastDecayAt: number;
  /** malId -> last explicit event (LRU by `at`). */
  events: Record<string, TasteEvent>;
  /** Never show again. */
  nope: number[];
  /** Shown for >= 1.5 s. */
  seen: number[];
  /** Fast skips: malId -> time, eligible again after 14 d. */
  skippedAt: Record<string, number>;
  seedUsedAt: Record<string, number>;
  cursors: Record<string, number>;
}

export const initialTasteState: TasteState = {
  schemaVersion: TASTE_SCHEMA_VERSION,
  seedGenres: [],
  pickerDone: false,
  genreW: {},
  tagW: {},
  lastDecayAt: 0,
  events: {},
  nope: [],
  seen: [],
  skippedAt: {},
  seedUsedAt: {},
  cursors: {},
};

export interface ActionPayload {
  malId: number;
  kind: ActionKind;
  genres: string[];
  tags: [string, number][];
  now: number;
}

/** A later, weaker action must not overwrite a stronger one (e.g. opening a liked card). */
const EVENT_RANK: Record<ActionKind, number> = {
  skip: 0,
  dwell: 1,
  open: 1,
  watchlist: 2,
  watched: 3,
  loved: 3,
  like: 4,
  nope: 5,
};

function capRecord<T>(rec: Record<string, T>, cap: number, key: (v: T) => number): void {
  const keys = Object.keys(rec);
  if (keys.length <= cap) return;
  keys
    .sort((a, b) => key(rec[a]) - key(rec[b]))
    .slice(0, keys.length - cap)
    .forEach((k) => delete rec[k]);
}

function pushRing(arr: number[], id: number, cap: number): void {
  if (arr.includes(id)) return;
  arr.push(id);
  if (arr.length > cap) arr.splice(0, arr.length - cap);
}

/** Lazy decay: shrink all weights by the half-life elapsed since the last decay. */
function decayIfDue(state: TasteState, now: number): void {
  if (state.lastDecayAt > 0) {
    const f = decayFactor(now - state.lastDecayAt);
    if (f < 0.999) {
      decayWeights(state.genreW, f);
      decayWeights(state.tagW, f);
      state.lastDecayAt = now;
    }
  } else {
    state.lastDecayAt = now;
  }
}

const tasteSlice = createSlice({
  name: 'taste',
  initialState: initialTasteState,
  reducers: {
    setSeedGenres: (state, action: PayloadAction<string[]>) => {
      state.seedGenres = [...new Set(action.payload)].slice(0, 12);
      state.pickerDone = true;
    },
    skipPicker: (state) => {
      state.pickerDone = true;
    },
    recordAction: (state, action: PayloadAction<ActionPayload>) => {
      const { malId, kind, genres, tags, now } = action.payload;
      decayIfDue(state, now);
      applyDelta(state.genreW, state.tagW, genres, tags, SIGNAL_DELTA[kind], TAGS_ONLY.has(kind));
      const id = String(malId);
      // `loved` upgrades an existing `watched`; keep the strongest kind visible in events.
      const prev = state.events[id];
      if (!prev || EVENT_RANK[kind] >= EVENT_RANK[prev.k]) {
        state.events[id] = { k: kind, at: now, g: genres, t: tags };
      }
      capRecord(state.events, EVENTS_CAP, (e) => e.at);
      if (kind === 'nope') pushRing(state.nope, malId, NOPE_CAP);
      if (kind !== 'skip' && kind !== 'dwell') pushRing(state.seen, malId, SEEN_CAP);
      if (kind === 'like' || kind === 'watched' || kind === 'watchlist' || kind === 'nope') {
        delete state.skippedAt[id];
      }
    },
    /** Inverse of recordAction for undo (toast). */
    undoAction: (state, action: PayloadAction<ActionPayload>) => {
      const { malId, kind, genres, tags } = action.payload;
      applyDelta(state.genreW, state.tagW, genres, tags, -SIGNAL_DELTA[kind], TAGS_ONLY.has(kind));
      // Only drop the event if it is the one being undone; a stronger action stays.
      if (state.events[String(malId)]?.k === kind) delete state.events[String(malId)];
      if (kind === 'nope') state.nope = state.nope.filter((i) => i !== malId);
      state.seen = state.seen.filter((i) => i !== malId);
    },
    /** Batched: cards shown >= 1.5 s, and cards swiped past in < 1.5 s. */
    recordImpressions: (
      state,
      action: PayloadAction<{
        seen: number[];
        skipped: Array<{ malId: number; genres: string[]; tags: [string, number][] }>;
        now: number;
      }>
    ) => {
      const { seen, skipped, now } = action.payload;
      decayIfDue(state, now);
      for (const id of seen) pushRing(state.seen, id, SEEN_CAP);
      for (const s of skipped) {
        applyDelta(state.genreW, state.tagW, s.genres, s.tags, SIGNAL_DELTA.skip, true);
        state.skippedAt[String(s.malId)] = now;
      }
      capRecord(state.skippedAt, SKIPPED_CAP, (t) => t);
    },
    setCursor: (state, action: PayloadAction<{ key: string; page: number }>) => {
      state.cursors[action.payload.key] = action.payload.page;
      capRecord(state.cursors, CURSOR_CAP, () => 0);
    },
    markSeedsUsed: (state, action: PayloadAction<{ ids: number[]; now: number }>) => {
      for (const id of action.payload.ids) state.seedUsedAt[String(id)] = action.payload.now;
      capRecord(state.seedUsedAt, SEED_USED_CAP, (t) => t);
    },
    /** Forget everything learned (Settings → Reset Discover taste). */
    resetTaste: () => ({ ...initialTasteState }),
    /** Clear only the skip/seen exclusion lists ("Reset skips" on the end card). */
    resetSkips: (state) => {
      state.seen = [];
      state.skippedAt = {};
    },
  },
});

export const {
  setSeedGenres,
  skipPicker,
  recordAction,
  undoAction,
  recordImpressions,
  setCursor,
  markSeedsUsed,
  resetTaste,
  resetSkips,
} = tasteSlice.actions;
export default tasteSlice.reducer;
