import { DEFAULT_PLAYBACK_PREFS, type PlaybackPrefs } from '@/utils/playbackPrefs';
import {
  cleanShowPlaybackMap,
  effectivePreferSub,
  mergeShowPlaybackMaps,
  patchShowPlaybackPrefs,
  pickSubtitleForPref,
  resolveShowPlayback,
  subtitlePrefFromOption,
} from '@/utils/showPlaybackPrefs';

const global: PlaybackPrefs = {
  ...DEFAULT_PLAYBACK_PREFS,
  defaultSpeed: 1.25,
  subtitlesDefault: true,
  preferredQuality: 720,
  autoSkipIntro: false,
};

describe('resolveShowPlayback', () => {
  it('uses the global defaults without an override', () => {
    expect(resolveShowPlayback(global, true, undefined)).toEqual({
      speed: 1.25,
      subtitlesDefault: true,
      subtitle: null,
      audio: 'sub',
      preferredQuality: 720,
      autoSkipIntro: false,
    });
    expect(resolveShowPlayback(global, false, null).audio).toBe('dub');
  });

  it('falls back per field (only overridden fields change)', () => {
    const r = resolveShowPlayback(global, true, { speed: 1.5 });
    expect(r.speed).toBe(1.5);
    expect(r.preferredQuality).toBe(720);
    expect(r.audio).toBe('sub');
    expect(r.autoSkipIntro).toBe(false);

    const r2 = resolveShowPlayback(global, true, { audio: 'dub', quality: 0, autoSkipIntro: true });
    expect(r2).toMatchObject({ speed: 1.25, audio: 'dub', preferredQuality: 0, autoSkipIntro: true });
  });

  it('subtitle override: off turns captions off, a language turns them on', () => {
    expect(resolveShowPlayback(global, true, { subtitle: { off: true } })).toMatchObject({
      subtitlesDefault: false,
      subtitle: null,
    });
    const offGlobal = { ...global, subtitlesDefault: false };
    expect(resolveShowPlayback(offGlobal, true, { subtitle: { lang: 'es', label: 'Spanish' } })).toMatchObject({
      subtitlesDefault: true,
      subtitle: { lang: 'es', label: 'Spanish' },
    });
  });
});

describe('effectivePreferSub', () => {
  it('show audio wins over the global torrent pref', () => {
    expect(effectivePreferSub(true, { audio: 'dub' })).toBe(false);
    expect(effectivePreferSub(false, { audio: 'sub' })).toBe(true);
    expect(effectivePreferSub(false, { speed: 2 })).toBe(false);
    expect(effectivePreferSub(true, undefined)).toBe(true);
  });
});

describe('patchShowPlaybackPrefs', () => {
  it('sets, clears and drops empty prefs', () => {
    const a = patchShowPlaybackPrefs(undefined, { speed: 2 });
    expect(a).toEqual({ speed: 2 });
    const b = patchShowPlaybackPrefs(a!, { audio: 'dub' });
    expect(b).toEqual({ speed: 2, audio: 'dub' });
    expect(patchShowPlaybackPrefs(b!, { speed: undefined, audio: undefined })).toBeNull();
    expect(patchShowPlaybackPrefs(undefined, { speed: -1 })).toBeNull();
  });
});

describe('cleanShowPlaybackMap', () => {
  it('keeps valid entries and drops junk', () => {
    expect(
      cleanShowPlaybackMap({
        '1': { speed: 1.5, audio: 'dub', subtitle: { lang: 'en', label: 'English' }, quality: 1080, autoSkipIntro: true },
        '2': { speed: 'fast', audio: 'x', subtitle: { foo: 1 } },
        '3': { subtitle: { off: true } },
        abc: { speed: 2 },
        '0': { speed: 2 },
        '4': null,
      })
    ).toEqual({
      '1': { speed: 1.5, audio: 'dub', subtitle: { lang: 'en', label: 'English' }, quality: 1080, autoSkipIntro: true },
      '3': { subtitle: { off: true } },
    });
    expect(cleanShowPlaybackMap(undefined)).toEqual({});
    expect(cleanShowPlaybackMap([1, 2])).toEqual({});
  });
});

describe('mergeShowPlaybackMaps', () => {
  it('keeps local entries, adds unknown shows', () => {
    expect(mergeShowPlaybackMaps({ '1': { speed: 2 } }, { '1': { speed: 1 }, '2': { audio: 'dub' } })).toEqual({
      '1': { speed: 2 },
      '2': { audio: 'dub' },
    });
  });
});

describe('subtitle matching', () => {
  const options = [
    { id: 'ext:0', srclang: 'es', label: 'Spanish' },
    { id: 'ext:1', srclang: 'en', label: 'English' },
    { id: 'emb:0', srclang: 'eng', label: 'English (Signs)' },
  ];

  it('matches the exact label first, then the language', () => {
    expect(pickSubtitleForPref(options, { lang: 'en', label: 'English (Signs)' })).toBe('emb:0');
    expect(pickSubtitleForPref(options, { lang: 'en-US', label: 'English CC' })).toBe('ext:1');
    expect(pickSubtitleForPref(options, { lang: 'es' })).toBe('ext:0');
    expect(pickSubtitleForPref(options, { lang: '', label: 'english' })).toBe('ext:1');
  });

  it('returns null when nothing matches or there is no preference', () => {
    expect(pickSubtitleForPref(options, { lang: 'fr', label: 'French' })).toBeNull();
    expect(pickSubtitleForPref(options, null)).toBeNull();
    expect(pickSubtitleForPref([], { lang: 'en' })).toBeNull();
  });

  it('builds the saved pref from an option', () => {
    expect(subtitlePrefFromOption(null)).toEqual({ off: true });
    expect(subtitlePrefFromOption({ srclang: 'en', label: 'English' })).toEqual({ lang: 'en', label: 'English' });
  });
});
