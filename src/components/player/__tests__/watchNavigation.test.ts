import {
  buildWatchHref,
  decideWatchFocus,
  newLaunchId,
  parseWatchParams,
  type WatchTarget,
} from '../watchNavigation';

const target = (malId: number, ep: number, launchId: string | null = null): WatchTarget => ({
  malId,
  episodeNumber: ep,
  resumeSeconds: null,
  launchId,
});

describe('parseWatchParams', () => {
  it('parses valid params', () => {
    expect(parseWatchParams({ malId: '52991', episodeNumber: '1', resumeSeconds: '120', launchId: 'x1' })).toEqual({
      malId: 52991,
      episodeNumber: 1,
      resumeSeconds: 120,
      launchId: 'x1',
    });
  });
  it('returns null without a valid malId / episode', () => {
    expect(parseWatchParams({})).toBeNull();
    expect(parseWatchParams({ malId: '5' })).toBeNull();
    expect(parseWatchParams({ malId: '0', episodeNumber: '1' })).toBeNull();
    expect(parseWatchParams({ malId: 'abc', episodeNumber: '1' })).toBeNull();
    expect(parseWatchParams(undefined)).toBeNull();
  });
  it('treats missing / zero resume as "use stored progress"', () => {
    expect(parseWatchParams({ malId: '5', episodeNumber: '2', resumeSeconds: '0' })?.resumeSeconds).toBeNull();
    expect(parseWatchParams({ malId: '5', episodeNumber: '2' })?.resumeSeconds).toBeNull();
    expect(parseWatchParams({ malId: '5', episodeNumber: '2' })?.launchId).toBeNull();
  });
  it('accepts array params (first value)', () => {
    expect(parseWatchParams({ malId: ['7', '8'], episodeNumber: ['3'] })?.malId).toBe(7);
  });
});

describe('buildWatchHref', () => {
  it('always carries malId + episodeNumber and round-trips', () => {
    const href = buildWatchHref({ malId: 1, episodeNumber: 4, resumeSeconds: 61.7, launchId: 'abc' });
    expect(href).toBe('/(root)/anime/watch-episode?malId=1&episodeNumber=4&resumeSeconds=61&launchId=abc');
    const qs = Object.fromEntries(new URLSearchParams(href.split('?')[1]));
    expect(parseWatchParams(qs)).toEqual({ malId: 1, episodeNumber: 4, resumeSeconds: 61, launchId: 'abc' });
  });
  it('omits empty resume / launch id', () => {
    expect(buildWatchHref({ malId: 1, episodeNumber: 4, resumeSeconds: 0 })).toBe(
      '/(root)/anime/watch-episode?malId=1&episodeNumber=4'
    );
  });
});

describe('newLaunchId', () => {
  it('is unique even within the same millisecond', () => {
    expect(newLaunchId(1000)).not.toBe(newLaunchId(1000));
  });
});

describe('decideWatchFocus', () => {
  const apothecary = { malId: 1, episodeNumber: 1 };
  const frieren = { malId: 2, episodeNumber: 1 };

  it('first visit from an explicit tap that already primed the launch: just expand', () => {
    expect(
      decideWatchFocus({ target: target(2, 1, 'L2'), playing: apothecary, activeLaunchId: 'L2', consumed: null })
    ).toBe('expand');
  });

  it('first visit with a request nobody started yet (deep link / history): launch', () => {
    expect(decideWatchFocus({ target: target(2, 1), playing: apothecary, activeLaunchId: null, consumed: null })).toBe(
      'launch'
    );
    // Cold start (web reload of a watch URL): no launch active yet, so the URL's request runs.
    expect(
      decideWatchFocus({ target: target(2, 1, 'L9'), playing: null, activeLaunchId: null, consumed: null })
    ).toBe('launch');
  });

  it('web back/forward replaying an older launch URL never swaps what is playing', () => {
    // Stack A ep1 -> B ep1 -> C ep1 (L3 active, C playing); browser back re-opens B's URL (L2).
    expect(
      decideWatchFocus({ target: target(2, 1, 'L2'), playing: frieren, activeLaunchId: 'L3', consumed: { launchId: 'L3' } })
    ).toBe('restore');
    expect(
      decideWatchFocus({ target: target(2, 1, 'L2'), playing: frieren, activeLaunchId: 'L3', consumed: null })
    ).toBe('restore');
    // Nothing playing (stream failed): leave the stale entry instead of starting it.
    expect(
      decideWatchFocus({ target: target(2, 1, 'L9'), playing: null, activeLaunchId: 'L1', consumed: null })
    ).toBe('dismiss');
  });

  it('opening the episode that is already playing restores it instead of restarting', () => {
    expect(decideWatchFocus({ target: target(1, 1), playing: apothecary, activeLaunchId: null, consumed: null })).toBe(
      'restore'
    );
  });

  it('back onto the watch screen never changes what is playing', () => {
    // Route was opened for Apothecary Ep1; autoplay / in-player taps moved playback on since.
    expect(
      decideWatchFocus({
        target: target(1, 1, 'L1'),
        playing: { malId: 1, episodeNumber: 3 },
        activeLaunchId: 'L1',
        consumed: { launchId: 'L1' },
      })
    ).toBe('restore');
    // Even when a different series is playing (started elsewhere), stale params must not launch.
    expect(
      decideWatchFocus({
        target: target(1, 1, 'L1'),
        playing: frieren,
        activeLaunchId: 'L2',
        consumed: { launchId: 'L1' },
      })
    ).toBe('restore');
  });

  it('back onto a stale watch screen with nothing playing dismisses it', () => {
    expect(
      decideWatchFocus({ target: target(1, 1, 'L1'), playing: null, activeLaunchId: null, consumed: { launchId: 'L1' } })
    ).toBe('dismiss');
  });

  it('the single watch route moved to the top by a new tap starts the new episode', () => {
    // Every tap goes through useStartWatching, which primes the launch first: already running.
    expect(
      decideWatchFocus({
        target: target(2, 1, 'L2'),
        playing: apothecary,
        activeLaunchId: 'L2',
        consumed: { launchId: 'L1' },
      })
    ).toBe('expand');
  });

  it('mini player expand (no launch id) restores what is playing', () => {
    expect(
      decideWatchFocus({ target: target(2, 1), playing: frieren, activeLaunchId: 'L2', consumed: null })
    ).toBe('restore');
    expect(
      decideWatchFocus({ target: target(2, 1), playing: frieren, activeLaunchId: 'L2', consumed: { launchId: 'L1' } })
    ).toBe('restore');
  });

  it('a route without params follows the session when one exists', () => {
    expect(decideWatchFocus({ target: null, playing: frieren, activeLaunchId: null, consumed: null })).toBe('restore');
    expect(decideWatchFocus({ target: null, playing: null, activeLaunchId: null, consumed: null })).toBe('expand');
  });

  it('replays the audit repro: back x N never launches', () => {
    // Every watch screen focus after its first is a re-focus of the single route with consumed params.
    const playing = { malId: 4, episodeNumber: 1 }; // Natsume
    for (const [mal, id] of [
      [3, 'L3'],
      [2, 'L2'],
      [1, 'L1'],
    ] as const) {
      expect(
        decideWatchFocus({ target: target(mal, 1, id), playing, activeLaunchId: 'L4', consumed: { launchId: id } })
      ).not.toBe('launch');
    }
  });
});
