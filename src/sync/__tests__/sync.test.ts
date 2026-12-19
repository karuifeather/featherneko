import {
  anilistTimeToMs,
  isoToMs,
  malToRemoteStatus,
  remoteToMalStatus,
  toLocalStatus,
  toRemoteStatus,
} from '../status';
import {
  applyPlanToSlices,
  buildLocalEntries,
  buildSavePayload,
  mergeLists,
  pruneTombstones,
  TOMBSTONE_MAX_AGE_MS,
} from '../merge';
import { backoffMs, dequeueOp, enqueueOp, orderedOps } from '../queue';
import {
  anilistAuthorizeUrl,
  makeCodeVerifier,
  malAuthorizeUrl,
  parseImplicitRedirect,
  parseRedirectParams,
} from '../oauth';
import type { LocalEntry, RemoteEntry } from '../types';

const L = (o: Partial<LocalEntry> & { malId: number }): LocalEntry => ({
  title: 'T',
  coverImage: '',
  status: 'plan',
  progress: 0,
  updatedAt: 1000,
  ...o,
});
const R = (o: Partial<RemoteEntry> & { malId: number }): RemoteEntry => ({
  status: 'PLANNING',
  progress: 0,
  updatedAt: 1000,
  ...o,
});

describe('status mapping', () => {
  it('maps every remote status to a local one', () => {
    expect(toLocalStatus('CURRENT')).toBe('watching');
    expect(toLocalStatus('REPEATING')).toBe('watching');
    expect(toLocalStatus('PAUSED')).toBe('on_hold');
    expect(toLocalStatus('PLANNING')).toBe('plan');
    expect(toLocalStatus('COMPLETED')).toBe('completed');
    expect(toLocalStatus('DROPPED')).toBe('dropped');
  });

  it('keeps richer remote statuses when local maps to the same thing', () => {
    expect(toRemoteStatus('on_hold', 'PAUSED')).toBe('PAUSED');
    expect(toRemoteStatus('on_hold')).toBe('PAUSED');
    expect(toRemoteStatus('watching', 'PAUSED')).toBe('CURRENT');
    expect(toRemoteStatus('watching', 'REPEATING')).toBe('REPEATING');
    expect(toRemoteStatus('completed', 'PAUSED')).toBe('COMPLETED');
    expect(toRemoteStatus('watching')).toBe('CURRENT');
    expect(toRemoteStatus('plan', 'CURRENT')).toBe('PLANNING');
  });

  it('round-trips MAL statuses', () => {
    expect(malToRemoteStatus('on_hold')).toBe('PAUSED');
    expect(malToRemoteStatus('watching', true)).toBe('REPEATING');
    expect(malToRemoteStatus('plan_to_watch')).toBe('PLANNING');
    for (const s of ['CURRENT', 'PLANNING', 'COMPLETED', 'DROPPED', 'PAUSED', 'REPEATING'] as const) {
      const m = remoteToMalStatus(s);
      expect(malToRemoteStatus(m.status, m.isRewatching)).toBe(s);
    }
  });

  it('normalizes timestamps to ms', () => {
    expect(anilistTimeToMs(1700000000)).toBe(1700000000000);
    expect(anilistTimeToMs(1700000000000)).toBe(1700000000000);
    expect(anilistTimeToMs(0)).toBe(0);
    expect(anilistTimeToMs(null)).toBe(0);
    expect(isoToMs('2024-01-01T00:00:00+00:00')).toBe(Date.UTC(2024, 0, 1));
    expect(isoToMs('garbage')).toBe(0);
  });
});

describe('buildLocalEntries', () => {
  it('derives progress from watch history, stamps from sync stamps, and skips hidden', () => {
    const out = buildLocalEntries(
      {
        watchlist: {
          items: [
            {
              malId: 1,
              title: 'A',
              coverImage: '',
              addedAt: 10,
              status: 'watching',
            },
            { malId: 2, title: 'B', coverImage: '', addedAt: 10, hidden: true },
            { malId: 3, title: 'C', coverImage: '', addedAt: 50 },
          ],
        },
        watchHistory: { byAnime: { '1': [1, 5, 3] } },
      },
      { '1': 99 }
    );
    expect(out.map((e) => e.malId)).toEqual([1, 3]);
    expect(out[0]).toMatchObject({
      progress: 5,
      updatedAt: 99,
      status: 'watching',
    });
    expect(out[1]).toMatchObject({
      progress: 0,
      updatedAt: 50,
      status: 'plan',
    });
  });
});

describe('mergeLists', () => {
  const base = { meta: {}, tombstones: {}, now: 5000 };

  it('newer remote status wins; progress = max both ways', () => {
    const plan = mergeLists({
      ...base,
      local: [L({ malId: 1, status: 'plan', progress: 2, updatedAt: 1000 })],
      remote: [
        R({
          malId: 1,
          status: 'CURRENT',
          progress: 7,
          updatedAt: 2000,
          mediaId: 11,
          entryId: 21,
        }),
      ],
    });
    expect(plan.localChanges).toEqual([{ malId: 1, status: 'watching', progressTo: 7, anilistId: 11 }]);
    expect(plan.pushes).toEqual([]);
    expect(plan.meta['1']).toEqual({
      mediaId: 11,
      entryId: 21,
      remoteStatus: 'CURRENT',
      remoteProgress: 7,
      remoteUpdatedAt: 2000,
    });
  });

  it('newer local status is pushed; local progress ahead is pushed even when remote is newer', () => {
    const a = mergeLists({
      ...base,
      local: [L({ malId: 1, status: 'completed', progress: 3, updatedAt: 3000 })],
      remote: [R({ malId: 1, status: 'CURRENT', progress: 3, updatedAt: 2000 })],
    });
    expect(a.pushes).toEqual([{ malId: 1, kind: 'save' }]);
    expect(a.localChanges).toEqual([]);

    const b = mergeLists({
      ...base,
      local: [L({ malId: 1, status: 'watching', progress: 9, updatedAt: 1000 })],
      remote: [R({ malId: 1, status: 'CURRENT', progress: 4, updatedAt: 2000 })],
    });
    expect(b.pushes).toEqual([{ malId: 1, kind: 'save' }]);
  });

  it('treats remote PAUSED and local on_hold as in sync', () => {
    const plan = mergeLists({
      ...base,
      local: [L({ malId: 1, status: 'on_hold', progress: 3, updatedAt: 9000 })],
      remote: [R({ malId: 1, status: 'PAUSED', progress: 3, updatedAt: 2000 })],
    });
    expect(plan.pushes).toEqual([]);
    expect(plan.localChanges).toEqual([]);
  });

  it('adds remote-only entries locally', () => {
    const plan = mergeLists({
      ...base,
      local: [],
      remote: [
        R({
          malId: 5,
          status: 'COMPLETED',
          progress: 12,
          title: 'X',
          coverImage: 'c',
          mediaId: 55,
        }),
      ],
    });
    expect(plan.localChanges).toEqual([
      {
        malId: 5,
        add: {
          malId: 5,
          title: 'X',
          coverImage: 'c',
          addedAt: 5000,
          status: 'completed',
          anilistId: 55,
        },
        progressTo: 12,
      },
    ]);
  });

  it('respects tombstones newer than the remote entry, else resurrects and resolves', () => {
    const del = mergeLists({
      ...base,
      tombstones: { '5': 3000 },
      local: [],
      remote: [R({ malId: 5, updatedAt: 2000, entryId: 9 })],
    });
    expect(del.pushes).toEqual([{ malId: 5, kind: 'delete' }]);
    expect(del.localChanges).toEqual([]);
    expect(del.meta['5'].entryId).toBe(9);

    const readd = mergeLists({
      ...base,
      tombstones: { '5': 1000 },
      local: [],
      remote: [R({ malId: 5, updatedAt: 2000 })],
    });
    expect(readd.pushes).toEqual([]);
    expect(readd.localChanges).toHaveLength(1);
    expect(readd.resolvedTombstones).toContain(5);

    const gone = mergeLists({
      ...base,
      tombstones: { '8': 1 },
      local: [],
      remote: [],
    });
    expect(gone.resolvedTombstones).toEqual([8]);
  });

  it('local-only: pushes new entries, removes ones deleted remotely since last sync', () => {
    const plan = mergeLists({
      ...base,
      lastSyncAt: 4000,
      meta: {
        '1': { remoteUpdatedAt: 1500, mediaId: 11 },
        '2': { remoteUpdatedAt: 1500 },
      },
      local: [
        L({ malId: 1, updatedAt: 1000 }), // synced before, untouched since -> deleted remotely
        L({ malId: 2, updatedAt: 4500 }), // changed locally after last sync -> push
        L({ malId: 3, updatedAt: 100 }), // never synced -> push
      ],
      remote: [],
    });
    expect(plan.localRemovals).toEqual([1]);
    expect(plan.pushes).toEqual([
      { malId: 2, kind: 'save' },
      { malId: 3, kind: 'save' },
    ]);
  });

  it('ignores hidden ids on both sides and keeps their meta', () => {
    const plan = mergeLists({
      ...base,
      ignore: new Set([1]),
      meta: { '1': { mediaId: 11 } },
      local: [L({ malId: 1, progress: 5 })],
      remote: [R({ malId: 1, status: 'DROPPED', updatedAt: 9999 })],
    });
    expect(plan.localChanges).toEqual([]);
    expect(plan.pushes).toEqual([]);
    expect(plan.meta['1']).toEqual({ mediaId: 11 });
  });
});

describe('applyPlanToSlices', () => {
  it('adds, updates, removes and back-fills history without duplicates', () => {
    const out = applyPlanToSlices(
      {
        watchlist: {
          items: [
            {
              malId: 1,
              title: 'A',
              coverImage: '',
              addedAt: 1,
              status: 'plan',
            },
            { malId: 2, title: 'B', coverImage: '', addedAt: 1 },
          ],
        },
        watchHistory: { byAnime: { '1': [2] } },
      },
      {
        localChanges: [
          { malId: 1, status: 'watching', progressTo: 3, anilistId: 11 },
          {
            malId: 9,
            add: {
              malId: 9,
              title: 'N',
              coverImage: '',
              addedAt: 5,
              status: 'plan',
            },
          },
        ],
        localRemovals: [2],
      }
    );
    expect(out.items.map((i) => i.malId)).toEqual([9, 1]);
    expect(out.items[1]).toMatchObject({ status: 'watching', anilistId: 11 });
    expect(out.byAnime['1'].sort()).toEqual([1, 2, 3]);
  });
});

describe('buildSavePayload', () => {
  it('never regresses known remote progress and preserves on-hold as PAUSED', () => {
    expect(
      buildSavePayload(L({ malId: 1, status: 'on_hold', progress: 2, anilistId: 7 }), {
        remoteStatus: 'PAUSED',
        remoteProgress: 5,
      })
    ).toEqual({ malId: 1, mediaId: 7, status: 'PAUSED', progress: 5 });
  });
});

describe('tombstones', () => {
  it('prunes old ones', () => {
    const now = TOMBSTONE_MAX_AGE_MS + 10;
    expect(pruneTombstones({ '1': 0, '2': now - 5 }, now)).toEqual({
      '2': now - 5,
    });
  });
});

describe('queue', () => {
  it('coalesces per malId with latest intent winning', () => {
    let q = enqueueOp({}, 1, 'save', 10);
    q = enqueueOp(q, 1, 'save', 20);
    expect(q['1']).toEqual({ malId: 1, kind: 'save', enqueuedAt: 10 });
    q = enqueueOp(q, 1, 'delete', 30);
    expect(q['1'].kind).toBe('delete');
    q = enqueueOp(q, 2, 'save', 5);
    expect(orderedOps(q).map((o) => o.malId)).toEqual([2, 1]);
    q = dequeueOp(q, 1);
    expect(Object.keys(q)).toEqual(['2']);
  });

  it('backs off exponentially with a cap', () => {
    expect(backoffMs(1)).toBe(5000);
    expect(backoffMs(3)).toBe(20000);
    expect(backoffMs(50)).toBe(600000);
  });
});

describe('oauth helpers', () => {
  it('parses query and fragment params', () => {
    expect(parseRedirectParams('featherneko://oauth/mal?code=abc&state=s%201')).toEqual({ code: 'abc', state: 's 1' });
    expect(parseRedirectParams('x://y#a=1&b=2')).toEqual({ a: '1', b: '2' });
  });

  it('parses the AniList implicit redirect', () => {
    const r = parseImplicitRedirect(
      'featherneko://oauth/anilist#access_token=TOK&token_type=Bearer&expires_in=100',
      1000
    );
    expect(r).toEqual({ ok: true, accessToken: 'TOK', expiresAt: 101000 });
    expect(parseImplicitRedirect('featherneko://oauth/anilist?error=access_denied', 0)).toEqual({
      ok: false,
      error: 'access_denied',
    });
    expect(parseImplicitRedirect('featherneko://oauth/anilist', 0).ok).toBe(false);
  });

  it('builds authorize URLs', () => {
    expect(anilistAuthorizeUrl('123')).toBe(
      'https://anilist.co/api/v2/oauth/authorize?client_id=123&response_type=token'
    );
    const u = malAuthorizeUrl({
      clientId: 'c',
      redirectUri: 'featherneko://oauth/mal',
      codeChallenge: 'v',
      state: 's',
    });
    expect(u).toContain('code_challenge_method=plain');
    expect(u).toContain('redirect_uri=featherneko%3A%2F%2Foauth%2Fmal');
  });

  it('makes RFC 7636 verifiers', () => {
    const bytes = new Uint8Array(96).map((_, i) => (i * 37) % 256);
    const v = makeCodeVerifier(bytes);
    expect(v).toHaveLength(128);
    expect(v).toMatch(/^[A-Za-z0-9\-._~]+$/);
    expect(makeCodeVerifier(bytes, 10)).toHaveLength(43);
  });
});
