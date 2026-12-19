import { describeAutoSwitch, shouldDeferPlaybackError } from '../sourceFallback';

describe('shouldDeferPlaybackError', () => {
  it('defers only when the app is not active', () => {
    expect(shouldDeferPlaybackError('active')).toBe(false);
    expect(shouldDeferPlaybackError('background')).toBe(true);
    expect(shouldDeferPlaybackError('inactive')).toBe(true);
    expect(shouldDeferPlaybackError(null)).toBe(false);
  });
  it('never defers in picture-in-picture (playback is visible)', () => {
    expect(shouldDeferPlaybackError('background', true)).toBe(false);
  });
});

describe('describeAutoSwitch', () => {
  it('names both providers when the provider changed', () => {
    expect(describeAutoSwitch('AniZone', 'AniKoto')).toBe('Switched to AniKoto — AniZone failed');
  });
  it('handles a stream switch within the same provider', () => {
    expect(describeAutoSwitch('AniZone', 'AniZone')).toBe(
      'Switched to another AniZone stream — the previous one failed'
    );
  });
  it('handles unknown labels', () => {
    expect(describeAutoSwitch('', 'AniKoto')).toBe('Switched to AniKoto — previous source failed');
    expect(describeAutoSwitch('AniZone', null)).toBe('Switched source — AniZone failed');
    expect(describeAutoSwitch(null, null)).toBe('Switched source — the previous one failed');
  });
});
