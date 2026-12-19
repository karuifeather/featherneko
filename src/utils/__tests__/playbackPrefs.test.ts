import { DEFAULT_PLAYBACK_PREFS, mergePlaybackPrefs } from '../playbackPrefs';

describe('playback prefs', () => {
  it('defaults when missing (legacy persisted state)', () => {
    expect(mergePlaybackPrefs(undefined)).toEqual(DEFAULT_PLAYBACK_PREFS);
    expect(mergePlaybackPrefs({})).toEqual(DEFAULT_PLAYBACK_PREFS);
  });

  it('merges partial and rejects invalid values', () => {
    expect(mergePlaybackPrefs({ autoSkipIntro: true, defaultSpeed: -2 })).toEqual({
      ...DEFAULT_PLAYBACK_PREFS,
      autoSkipIntro: true,
    });
  });

  it('keeps a valid preferredQuality and rejects junk', () => {
    expect(mergePlaybackPrefs({ preferredQuality: 720 }).preferredQuality).toBe(720);
    expect(mergePlaybackPrefs({ preferredQuality: -1 }).preferredQuality).toBe(0);
    expect(mergePlaybackPrefs({ preferredQuality: 'x' as unknown as number }).preferredQuality).toBe(0);
  });
});
