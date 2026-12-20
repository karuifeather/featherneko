// Jest cannot load RTK's ESM immer build; the builder only needs pure helpers from the slices.
jest.mock('@reduxjs/toolkit', () => ({
  createSlice: () => ({ actions: {}, reducer: () => ({}) }),
}));

import {
  animeDeepLink,
  buildWidgetSnapshot,
  widgetAiringMalIds,
  WIDGET_UP_NEXT_MAX,
} from '@/widget/buildWidgetSnapshot';
import { airingAlertsCacheKey } from '@/utils/airingCacheKey';
import type { WatchlistItem } from '@/state/watchlistSlice';
import type { ContinueWatchingEntry } from '@/state/continueWatchingSlice';
import type { AiringMedia } from '@/utils/episodeAlerts';

const NOW = 1_700_000_000_000;
const NOW_S = NOW / 1000;

const wl = (malId: number, extra: Partial<WatchlistItem> = {}): WatchlistItem => ({
  malId,
  anilistId: malId + 1000,
  title: `Show ${malId}`,
  coverImage: '',
  addedAt: 0,
  status: 'watching',
  ...extra,
});

const media = (malId: number, airingIn: number, episode = 5, extra: Partial<AiringMedia> = {}): AiringMedia => ({
  id: malId + 1000,
  idMal: malId,
  title: { english: `AL ${malId}`, romaji: `AL romaji ${malId}` },
  nextAiringEpisode: { airingAt: NOW_S + airingIn, episode },
  ...extra,
});

const cw = (malId: number, extra: Partial<ContinueWatchingEntry> = {}): ContinueWatchingEntry => ({
  malId,
  anilistId: malId + 1000,
  title: `Show ${malId}`,
  coverImage: '',
  episodeNumber: 3,
  lastWatchedAt: NOW - 1000,
  ...extra,
});

describe('buildWidgetSnapshot', () => {
  it('returns an empty snapshot for empty state', () => {
    expect(buildWidgetSnapshot({ now: NOW })).toEqual({
      v: 1,
      generatedAt: NOW,
      upNext: [],
      continueWatching: null,
    });
  });

  it('lists upcoming episodes soonest first with deep links', () => {
    const snap = buildWidgetSnapshot({
      watchlist: [wl(1), wl(2, { status: 'plan' }), wl(3)],
      airingMedia: [media(1, 7200, 4), media(2, 60, 9), media(3, 3600, 1)],
      now: NOW,
    });
    expect(snap.upNext.map((u) => u.malId)).toEqual([2, 3, 1]);
    expect(snap.upNext[0]).toEqual({
      malId: 2,
      title: 'Show 2',
      episode: 9,
      airingAt: NOW_S + 60,
      url: 'featherneko://anime/details/2',
    });
  });

  it('drops aired episodes, completed/dropped shows and shows not on the watchlist', () => {
    const snap = buildWidgetSnapshot({
      watchlist: [wl(1), wl(2, { status: 'completed' }), wl(3, { status: 'dropped' }), wl(4)],
      airingMedia: [media(1, -10), media(2, 100), media(3, 100), media(4, 100), media(5, 100)],
      now: NOW,
    });
    expect(snap.upNext.map((u) => u.malId)).toEqual([4]);
  });

  it('excludes hidden titles from both sections', () => {
    const snap = buildWidgetSnapshot({
      watchlist: [wl(1, { hidden: true }), wl(2)],
      airingMedia: [media(1, 100), media(2, 200)],
      continueEntries: [cw(1, { lastWatchedAt: NOW }), cw(2, { lastWatchedAt: NOW - 5000 })],
      now: NOW,
    });
    expect(snap.upNext.map((u) => u.malId)).toEqual([2]);
    expect(snap.continueWatching?.malId).toBe(2);
  });

  it('excludes anything in the vault (by AniList id)', () => {
    const snap = buildWidgetSnapshot({
      watchlist: [wl(1), wl(2), wl(3)],
      airingMedia: [media(1, 100), media(2, 200), media(3, 300)],
      continueEntries: [cw(3, { lastWatchedAt: NOW }), cw(1, { lastWatchedAt: NOW - 10 })],
      vault: {
        watchlist: [{ anilistId: 1001, title: 'x', cover: '', addedAt: 0, status: 'watching' }],
        history: [],
        dismissed: [1003],
      },
      now: NOW,
    });
    expect(snap.upNext.map((u) => u.malId)).toEqual([2]);
    expect(snap.continueWatching).toBeNull();
  });

  it('caps the list and keeps one entry per show', () => {
    const items = Array.from({ length: 12 }, (_, i) => wl(i + 1));
    const snap = buildWidgetSnapshot({
      watchlist: items,
      airingMedia: [...items.map((i) => media(i.malId, i.malId * 60)), media(1, 999)],
      now: NOW,
    });
    expect(snap.upNext).toHaveLength(WIDGET_UP_NEXT_MAX);
    expect(new Set(snap.upNext.map((u) => u.malId)).size).toBe(WIDGET_UP_NEXT_MAX);
    expect(snap.upNext[0].airingAt).toBe(NOW_S + 60);
  });

  it('uses the title language preference', () => {
    const snap = buildWidgetSnapshot({
      watchlist: [wl(1, { titleEnglish: 'Frieren', titleRomaji: 'Sousou no Frieren' })],
      airingMedia: [media(1, 100)],
      continueEntries: [cw(1, { titleEnglish: 'Frieren', titleRomaji: 'Sousou no Frieren' })],
      titleLanguage: 'romaji',
      now: NOW,
    });
    expect(snap.upNext[0].title).toBe('Sousou no Frieren');
    expect(snap.continueWatching?.title).toBe('Sousou no Frieren');
  });

  it('picks the most recent valid continue-watching entry, skipping sampled ones', () => {
    const snap = buildWidgetSnapshot({
      continueEntries: [
        // Sampled: 30s into a 24 min episode doesn't count.
        cw(7, { lastWatchedAt: NOW, progressSeconds: 30 }),
        cw(8, { lastWatchedAt: NOW - 50, episodeNumber: 12 }),
        { malId: 0, title: '', episodeNumber: 1 } as unknown as ContinueWatchingEntry,
        cw(9, { lastWatchedAt: NOW - 100 }),
      ],
      durationByKey: { '7-3': 1440 },
      now: NOW,
    });
    expect(snap.continueWatching).toEqual({
      malId: 8,
      title: 'Show 8',
      episode: 12,
      url: animeDeepLink(8),
    });
  });
});

describe('widgetAiringMalIds', () => {
  it('matches the key the episode-alerts sync caches under', () => {
    const items = [wl(5), wl(2, { status: 'plan' }), wl(9, { hidden: true }), wl(3, { status: 'completed' })];
    // EpisodeAlertsSync filters hidden items, then fetchMedia keys by the sorted unique ids.
    expect(airingAlertsCacheKey(widgetAiringMalIds(items))).toBe('2,5');
    expect(airingAlertsCacheKey([5, 2, 5])).toBe('2,5');
  });
});
