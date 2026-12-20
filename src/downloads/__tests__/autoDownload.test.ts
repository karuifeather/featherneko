import {
  countPendingAutoDownloads,
  DEFAULT_AUTO_DOWNLOAD_PREFS,
  mergeAutoDownloadPrefs,
  pickWatchedAutoDownloads,
  shouldAutoDownload,
  type AutoDownloadPrefs,
  type AutoDownloadState,
} from '@/downloads/autoDownload';
import type { DownloadRecord } from '@/downloads/types';

const rec = (
  malId: number,
  ep: number,
  status: DownloadRecord['status'],
  auto?: boolean
): DownloadRecord => ({
  id: `${malId}-${ep}`,
  malId,
  episodeNumber: ep,
  animeTitle: 'A',
  status,
  resolve: { malId, episodeNumber: ep, engine: 'direct', dub: false },
  dirName: `${malId}-${ep}`,
  bytesWritten: 0,
  totalBytes: 0,
  progress: 0,
  ...(auto ? { auto: true as const } : {}),
  createdAt: 0,
  updatedAt: 0,
});

const items = (...rs: DownloadRecord[]) => Object.fromEntries(rs.map((r) => [r.id, r]));

function makeState(
  prefs: Partial<AutoDownloadPrefs> = {},
  extra: Partial<AutoDownloadState> = {}
): AutoDownloadState {
  return {
    settings: { autoDownload: { ...DEFAULT_AUTO_DOWNLOAD_PREFS, enabled: true, ...prefs } },
    downloads: { items: {} },
    watchlist: { items: [{ malId: 10, status: 'watching' }] },
    continueWatching: { entries: [] },
    watchHistory: { byAnime: { '10': [1, 2, 3] } },
    ...extra,
  };
}

const finished = { malId: 10, episodeNumber: 3 };
const next = { episodeNumber: 4, aired: true };
const wifi = { isWifi: true };

describe('shouldAutoDownload', () => {
  it('returns the next episode when everything allows it', () => {
    expect(shouldAutoDownload(makeState(), finished, next, wifi)).toEqual({ malId: 10, episodeNumber: 4 });
  });

  it('does nothing when the setting is off (default)', () => {
    expect(shouldAutoDownload(makeState({ enabled: false }), finished, next, wifi)).toBeNull();
    expect(shouldAutoDownload({}, finished, next, wifi)).toBeNull();
  });

  it('respects Wi-Fi only (cellular and unknown network block)', () => {
    expect(shouldAutoDownload(makeState(), finished, next, { isWifi: false })).toBeNull();
    expect(shouldAutoDownload(makeState(), finished, next, { isWifi: null })).toBeNull();
    expect(shouldAutoDownload(makeState({ wifiOnly: false }), finished, next, { isWifi: false })).toEqual({
      malId: 10,
      episodeNumber: 4,
    });
  });

  it('needs a next episode that aired and comes after the finished one', () => {
    expect(shouldAutoDownload(makeState(), finished, null, wifi)).toBeNull();
    expect(shouldAutoDownload(makeState(), finished, { episodeNumber: 4, aired: false }, wifi)).toBeNull();
    expect(shouldAutoDownload(makeState(), finished, { episodeNumber: 3, aired: true }, wifi)).toBeNull();
  });

  it('skips a next episode that is already watched', () => {
    const s = makeState({}, { watchHistory: { byAnime: { '10': [1, 2, 3, 4] } } });
    expect(shouldAutoDownload(s, finished, next, wifi)).toBeNull();
  });

  it('skips when the next episode already has a record (any status)', () => {
    for (const status of ['queued', 'downloading', 'paused', 'completed', 'failed'] as const) {
      const s = makeState({}, { downloads: { items: items(rec(10, 4, status)) } });
      expect(shouldAutoDownload(s, finished, next, wifi)).toBeNull();
    }
  });

  it('caps pending auto-downloads (manual and finished ones do not count)', () => {
    const pending = items(rec(20, 1, 'queued', true), rec(21, 1, 'paused', true));
    expect(shouldAutoDownload(makeState({ maxQueued: 2 }, { downloads: { items: pending } }), finished, next, wifi)).toBeNull();
    expect(
      shouldAutoDownload(makeState({ maxQueued: 3 }, { downloads: { items: pending } }), finished, next, wifi)
    ).not.toBeNull();
    const other = items(rec(20, 1, 'queued'), rec(21, 1, 'completed', true), rec(22, 1, 'failed', true));
    expect(shouldAutoDownload(makeState({ maxQueued: 1 }, { downloads: { items: other } }), finished, next, wifi)).not.toBeNull();
  });

  describe('scope', () => {
    it("'watching': watchlist status Watching or Continue Watching", () => {
      const planned = { watchlist: { items: [{ malId: 10, status: 'plan' }] } };
      expect(shouldAutoDownload(makeState({}, planned), finished, next, wifi)).toBeNull();
      expect(
        shouldAutoDownload(makeState({}, { ...planned, continueWatching: { entries: [{ malId: 10 }] } }), finished, next, wifi)
      ).not.toBeNull();
      expect(shouldAutoDownload(makeState({}, { watchlist: { items: [] } }), finished, next, wifi)).toBeNull();
    });

    it("'selected': only opted-in shows", () => {
      expect(shouldAutoDownload(makeState({ scope: 'selected' }), finished, next, wifi)).toBeNull();
      expect(
        shouldAutoDownload(makeState({ scope: 'selected', shows: { '10': true } }), finished, next, wifi)
      ).not.toBeNull();
      // Opted in but not on the watchlist at all still counts.
      expect(
        shouldAutoDownload(
          makeState({ scope: 'selected', shows: { '10': true } }, { watchlist: { items: [] } }),
          finished,
          next,
          wifi
        )
      ).not.toBeNull();
    });
  });
});

describe('mergeAutoDownloadPrefs', () => {
  it('fills defaults and drops junk', () => {
    expect(mergeAutoDownloadPrefs(undefined)).toEqual(DEFAULT_AUTO_DOWNLOAD_PREFS);
    expect(
      mergeAutoDownloadPrefs({
        enabled: true,
        maxQueued: 0,
        scope: 'x' as never,
        shows: { '5': true, abc: true, '6': false } as never,
      })
    ).toEqual({ ...DEFAULT_AUTO_DOWNLOAD_PREFS, enabled: true, shows: { '5': true } });
    expect(mergeAutoDownloadPrefs({ maxQueued: 3.6 }).maxQueued).toBe(4);
  });
});

describe('countPendingAutoDownloads', () => {
  it('counts unfinished auto records only', () => {
    expect(
      countPendingAutoDownloads(
        items(rec(1, 1, 'queued', true), rec(1, 2, 'resolving', true), rec(1, 3, 'completed', true), rec(1, 4, 'queued'))
      )
    ).toBe(2);
    expect(countPendingAutoDownloads(undefined)).toBe(0);
  });
});

describe('pickWatchedAutoDownloads', () => {
  const all = items(
    rec(10, 1, 'completed', true),
    rec(10, 2, 'completed', true),
    rec(10, 3, 'completed'),
    rec(10, 4, 'completed', true),
    rec(10, 5, 'downloading', true)
  );
  it('returns completed auto-downloads that are watched, except the kept episode', () => {
    const watched = { '10': [1, 2, 3, 5] };
    expect(pickWatchedAutoDownloads(all, watched).sort()).toEqual(['10-1', '10-2']);
    expect(pickWatchedAutoDownloads(all, watched, { malId: 10, episodeNumber: 2 })).toEqual(['10-1']);
    expect(pickWatchedAutoDownloads(all, undefined)).toEqual([]);
  });

  it('never deletes the finale (episode >= episode count), even when watched', () => {
    const finale = { ...rec(10, 12, 'completed', true), resolve: { ...rec(10, 12, 'completed').resolve, episodes: 12 } };
    const mid = { ...rec(10, 11, 'completed', true), resolve: { ...rec(10, 11, 'completed').resolve, episodes: 12 } };
    expect(pickWatchedAutoDownloads(items(finale, mid), { '10': [11, 12] })).toEqual(['10-11']);
  });
});
