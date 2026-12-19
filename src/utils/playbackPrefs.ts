export interface PlaybackPrefs {
  autoplayNext: boolean;
  autoSkipIntro: boolean;
  /** Next episode / autoplay / "Up next" jump over pure filler episodes (animefillerlist.com). */
  skipFiller: boolean;
  defaultSpeed: number;
  subtitlesDefault: boolean;
  dataSaver: boolean;
  /** Last chosen quality: max height in px, 0 = Auto (best available / data saver rule). */
  preferredQuality: number;
}

export const DEFAULT_PLAYBACK_PREFS: PlaybackPrefs = {
  autoplayNext: true,
  autoSkipIntro: false,
  skipFiller: false,
  defaultSpeed: 1,
  subtitlesDefault: true,
  dataSaver: false,
  preferredQuality: 0,
};

export function mergePlaybackPrefs(persisted?: Partial<PlaybackPrefs> | null): PlaybackPrefs {
  const p = persisted ?? {};
  return {
    autoplayNext: typeof p.autoplayNext === 'boolean' ? p.autoplayNext : DEFAULT_PLAYBACK_PREFS.autoplayNext,
    autoSkipIntro: typeof p.autoSkipIntro === 'boolean' ? p.autoSkipIntro : DEFAULT_PLAYBACK_PREFS.autoSkipIntro,
    skipFiller: typeof p.skipFiller === 'boolean' ? p.skipFiller : DEFAULT_PLAYBACK_PREFS.skipFiller,
    defaultSpeed:
      typeof p.defaultSpeed === 'number' && p.defaultSpeed > 0
        ? p.defaultSpeed
        : DEFAULT_PLAYBACK_PREFS.defaultSpeed,
    subtitlesDefault:
      typeof p.subtitlesDefault === 'boolean' ? p.subtitlesDefault : DEFAULT_PLAYBACK_PREFS.subtitlesDefault,
    dataSaver: typeof p.dataSaver === 'boolean' ? p.dataSaver : DEFAULT_PLAYBACK_PREFS.dataSaver,
    preferredQuality:
      typeof p.preferredQuality === 'number' && p.preferredQuality > 0
        ? Math.round(p.preferredQuality)
        : DEFAULT_PLAYBACK_PREFS.preferredQuality,
  };
}
