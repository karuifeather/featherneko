import { buildBackup, parseBackup, serializeBackup, BACKUP_VERSION } from '../format';
import { planRestore, summarizeBackup } from '../merge';
import { applyRestoreToState } from '../applyAction';

const state = {
  watchlist: { items: [{ malId: 1, title: 'A', coverImage: 'x', addedAt: 100, status: 'watching' as const }] },
  watchHistory: { byAnime: { '1': [1, 2] } },
  episodeProgress: { byKey: { '1-3': 50 }, durationByKey: { '1-3': 1400 } },
  continueWatching: {
    entries: [{ malId: 1, title: 'A', coverImage: 'x', episodeNumber: 3, lastWatchedAt: 500 }],
    maxEntries: 20,
  },
  notifications: {
    items: [{ id: '1:3', malId: 1, title: 'A', episode: 3, airingAt: 1, createdAt: 10, read: true }],
    lastAired: { '1': 3 },
  },
  settings: {
    theme: 'light',
    newEpisodeAlerts: true,
    debridTokens: { realdebrid: 'SECRET', alldebrid: '', torbox: '', premiumize: '' },
    realDebridApiToken: 'SECRET',
    reminders: { '9': { id: 9, title: 't', episode: 1, airingAt: 1, notificationId: 'n' } },
    vaultEnabled: true,
  },
};

describe('backup format', () => {
  it('round-trips and excludes secrets/vault/reminders by default', () => {
    const text = serializeBackup(buildBackup(state, { now: 42 }));
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('vaultEnabled');
    expect(text).not.toContain('notificationId');
    const res = parseBackup(text);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.backup.version).toBe(BACKUP_VERSION);
      expect(res.backup.data.watchlist).toHaveLength(1);
      expect(res.backup.data.settings.theme).toBe('light');
      expect(res.backup.data.secrets).toBeUndefined();
    }
  });

  it('includes tokens only when opted in', () => {
    const res = parseBackup(serializeBackup(buildBackup(state, { includeSecrets: true })));
    expect(res.ok && res.backup.data.secrets?.debridTokens.realdebrid).toBe('SECRET');
  });

  it('accepts on_hold and drops unknown statuses', () => {
    const raw = JSON.parse(serializeBackup(buildBackup(state, { now: 42 })));
    raw.data.watchlist = [
      { malId: 1, title: 'A', coverImage: '', addedAt: 1, status: 'on_hold' },
      { malId: 2, title: 'B', coverImage: '', addedAt: 1, status: 'paused' },
    ];
    const r = parseBackup(JSON.stringify(raw));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.backup.data.watchlist[0].status).toBe('on_hold');
      expect(r.backup.data.watchlist[1].status).toBeUndefined();
    }
  });

  it('rejects bad input', () => {
    expect(parseBackup('nope').ok).toBe(false);
    expect(parseBackup('{"app":"other"}').ok).toBe(false);
    const future = JSON.stringify({ app: 'featherneko', kind: 'backup', version: 99, data: {} });
    const r = parseBackup(future);
    expect(!r.ok && r.error).toMatch(/newer/);
  });

  it('drops malformed entries', () => {
    const file = buildBackup(state);
    const raw = JSON.parse(serializeBackup(file));
    raw.data.watchlist.push({ malId: -1, title: 'bad' }, { title: 'no id' });
    raw.data.watchHistory['abc'] = [1];
    const r = parseBackup(JSON.stringify(raw));
    expect(r.ok && r.backup.data.watchlist).toHaveLength(1);
    expect(r.ok && Object.keys(r.backup.data.watchHistory)).toEqual(['1']);
  });
});

describe('planRestore', () => {
  const incoming = parseBackup(
    JSON.stringify({
      app: 'featherneko',
      kind: 'backup',
      version: 1,
      exportedAt: 1,
      data: {
        watchlist: [
          { malId: 1, title: 'A new', coverImage: '', addedAt: 200, status: 'completed' },
          { malId: 2, title: 'B', coverImage: '', addedAt: 5 },
        ],
        watchHistory: { '1': [2, 3], '2': [1] },
        episodeProgress: { byKey: { '1-3': 900, '2-1': 10 }, durationByKey: { '1-3': 1 } },
        continueWatching: [
          { malId: 1, title: 'A', coverImage: '', episodeNumber: 2, lastWatchedAt: 100 },
          { malId: 2, title: 'B', coverImage: '', episodeNumber: 1, lastWatchedAt: 900 },
        ],
        notifications: {
          items: [{ id: '1:3', malId: 1, title: 'A', episode: 3, airingAt: 1, createdAt: 10, read: false }],
          lastAired: { '1': 2, '2': 1 },
        },
        settings: { theme: 'dark' },
      },
    })
  );
  if (!incoming.ok) throw new Error('fixture');
  const backup = incoming.backup;

  it('summarizes counts', () => {
    const c = summarizeBackup(backup.data);
    expect(c.watchlist).toBe(2);
    expect(c.watchedEpisodes).toBe(3);
  });

  it('merge keeps newer per entry and unions history', () => {
    const p = planRestore(state, backup, 'merge');
    const items = p.watchlist.items as { malId: number; title: string }[];
    expect(items.find((i) => i.malId === 1)?.title).toBe('A new');
    expect(items).toHaveLength(2);
    expect(p.watchHistory.byAnime['1']).toEqual([1, 2, 3]);
    expect(p.episodeProgress.byKey['1-3']).toBe(900);
    expect(p.episodeProgress.durationByKey['1-3']).toBe(1400);
    // local cw malId 1 (500) newer than incoming (100); malId 2 (900) is first
    expect(p.continueWatching.entries.map((e) => [e.malId, e.episodeNumber])).toEqual([[2, 1], [1, 3]]);
    expect((p.notifications.items as { read: boolean }[])[0].read).toBe(true);
    expect(p.notifications.lastAired).toEqual({ '1': 3, '2': 1 });
    expect(p.settings).toEqual({});
  });

  it('replace overwrites and applies settings', () => {
    const p = planRestore(state, backup, 'replace');
    expect(p.watchHistory.byAnime['1']).toEqual([2, 3]);
    expect(p.settings.theme).toBe('dark');
    const next = applyRestoreToState(state as never, p) as typeof state;
    expect(next.settings.theme).toBe('dark');
    expect(next.settings.newEpisodeAlerts).toBe(true);
    expect(next.settings.debridTokens.realdebrid).toBe('SECRET');
    expect(next.watchlist.items).toHaveLength(2);
  });
});

describe('per-show playback prefs in backups', () => {
  const withShow = {
    ...state,
    settings: { ...state.settings, showPlayback: { '1': { speed: 1.5, audio: 'dub' }, junk: { speed: 2 } } },
  };

  it('round-trips the optional showPlayback map (invalid keys dropped)', () => {
    const res = parseBackup(serializeBackup(buildBackup(withShow, { now: 1 })));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.backup.data.settings.showPlayback).toEqual({ '1': { speed: 1.5, audio: 'dub' } });
  });

  it('omits the field when there are no per-show prefs, and old backups parse without it', () => {
    const file = buildBackup(state, { now: 1 });
    expect(file.data.settings.showPlayback).toBeUndefined();
    const res = parseBackup(serializeBackup(file));
    expect(res.ok && res.backup.data.settings.showPlayback).toBeUndefined();
  });

  it('drops junk entries from a hand-edited file', () => {
    const file = buildBackup(state, { now: 1 }) as unknown as { data: { settings: Record<string, unknown> } };
    file.data.settings.showPlayback = { '5': { speed: 'x' }, '6': { quality: 480 }, nope: 1 };
    const res = parseBackup(JSON.stringify(file));
    expect(res.ok && res.backup.data.settings.showPlayback).toEqual({ '6': { quality: 480 } });
  });

  it('merge keeps local per-show prefs and adds new shows; replace takes the backup', () => {
    const res = parseBackup(
      serializeBackup(
        buildBackup(
          { ...state, settings: { ...state.settings, showPlayback: { '1': { speed: 2 }, '2': { audio: 'sub' } } } },
          { now: 1 }
        )
      )
    );
    if (!res.ok) throw new Error('parse failed');
    const merged = planRestore(withShow, res.backup, 'merge');
    expect(merged.settings.showPlayback).toEqual({ '1': { speed: 1.5, audio: 'dub' }, '2': { audio: 'sub' } });
    const applied = applyRestoreToState(withShow as unknown as Record<string, unknown>, merged);
    expect((applied.settings as Record<string, unknown>).showPlayback).toEqual(merged.settings.showPlayback);
    const replaced = planRestore(withShow, res.backup, 'replace');
    expect(replaced.settings.showPlayback).toEqual({ '1': { speed: 2 }, '2': { audio: 'sub' } });
  });
});

describe('custom lists in backups', () => {
  const card = (malId: number) => ({ malId, title: `T${malId}`, coverImage: '' });
  const withLists = {
    ...state,
    customLists: {
      lists: [
        { id: 'a', name: 'Comfy', emoji: '🍵', createdAt: 1, itemIds: [1, 2] },
        { id: 'b', name: 'Friends', createdAt: 2, itemIds: [] },
      ],
      animeById: { '1': card(1), '2': card(2) },
    },
  };
  const parse = (data: unknown) => {
    const r = parseBackup(JSON.stringify({ app: 'featherneko', kind: 'backup', version: 1, exportedAt: 1, data }));
    if (!r.ok) throw new Error(r.error);
    return r.backup;
  };

  it('round-trips lists', () => {
    const r = parseBackup(serializeBackup(buildBackup(withLists)));
    expect(r.ok && r.backup.data.customLists).toEqual(withLists.customLists);
    expect(r.ok && summarizeBackup(r.backup.data).customLists).toBe(2);
  });

  it('old backups without lists parse and leave local lists alone in both modes', () => {
    const old = parse({ watchlist: [], settings: {} });
    expect(old.data.customLists).toBeUndefined();
    expect(summarizeBackup(old.data).customLists).toBe(0);
    for (const mode of ['merge', 'replace'] as const) {
      const p = planRestore(withLists, old, mode);
      expect(p.customLists).toBeUndefined();
      const next = applyRestoreToState(withLists as never, p) as typeof withLists;
      expect(next.customLists).toBe(withLists.customLists);
    }
  });

  it('drops malformed lists and items without a card', () => {
    const b = parse({
      customLists: {
        lists: [
          { id: 'a', name: 'Ok', itemIds: [1, 1, 9, -2, 'x'] },
          { id: 'a', name: 'dup id' },
          { id: 'c', name: '  ' },
          { name: 'no id' },
          'junk',
        ],
        animeById: { '1': card(1), '5': card(5), '7': { malId: 7 } },
      },
    });
    expect(b.data.customLists).toEqual({
      lists: [{ id: 'a', name: 'Ok', createdAt: 0, itemIds: [1] }],
      animeById: { '1': card(1) },
    });
  });

  it('merge unions lists by id and items within shared lists', () => {
    const b = parse({
      customLists: {
        lists: [
          { id: 'a', name: 'Renamed elsewhere', createdAt: 1, itemIds: [3, 1] },
          { id: 'z', name: 'New', createdAt: 9, itemIds: [4] },
        ],
        animeById: { '1': { ...card(1), title: 'remote' }, '3': card(3), '4': card(4) },
      },
    });
    const p = planRestore(withLists, b, 'merge');
    expect(p.customLists!.lists.map((l) => [l.id, l.name, l.itemIds])).toEqual([
      ['a', 'Comfy', [1, 2, 3]],
      ['b', 'Friends', []],
      ['z', 'New', [4]],
    ]);
    expect(p.customLists!.animeById['1'].title).toBe('T1');
    expect(Object.keys(p.customLists!.animeById).sort()).toEqual(['1', '2', '3', '4']);
    // Input state is not mutated.
    expect(withLists.customLists.lists[0].itemIds).toEqual([1, 2]);
    const next = applyRestoreToState(withLists as never, p) as typeof withLists;
    expect(next.customLists.lists).toHaveLength(3);
  });

  it('replace overwrites lists when the backup has them', () => {
    const b = parse({ customLists: { lists: [], animeById: {} } });
    const p = planRestore(withLists, b, 'replace');
    const next = applyRestoreToState(withLists as never, p) as typeof withLists;
    expect(next.customLists).toEqual({ lists: [], animeById: {} });
  });
});

describe('watch dates in backups', () => {
  const local = { ...state, watchHistory: { byAnime: { '1': [1, 2] }, watchedAt: { '1-1': 300, '1-2': 50 } } };
  const file = buildBackup(local, { now: 1 });

  it('round-trips watchedAt and drops invalid values', () => {
    const raw = JSON.parse(serializeBackup(file));
    raw.data.watchHistoryAt['1-9'] = 'x';
    const r = parseBackup(JSON.stringify(raw));
    expect(r.ok && r.backup.data.watchHistoryAt).toEqual({ '1-1': 300, '1-2': 50 });
  });

  it('older backups without dates still parse', () => {
    const raw = JSON.parse(serializeBackup(file));
    delete raw.data.watchHistoryAt;
    const r = parseBackup(JSON.stringify(raw));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(planRestore(local, r.backup, 'merge').watchHistory.watchedAt).toEqual({ '1-1': 300, '1-2': 50 });
    expect(planRestore(local, r.backup, 'replace').watchHistory.watchedAt).toEqual({});
  });

  it('merge keeps the earliest date, replace takes the backup', () => {
    const incoming = { ...file, data: { ...file.data, watchHistoryAt: { '1-1': 100, '1-2': 90, '2-1': 7 } } };
    expect(planRestore(local, incoming, 'merge').watchHistory.watchedAt).toEqual({ '1-1': 100, '1-2': 50, '2-1': 7 });
    expect(planRestore(local, incoming, 'replace').watchHistory.watchedAt).toEqual({ '1-1': 100, '1-2': 90, '2-1': 7 });
  });
});
