/**
 * Per-show playback preferences (key: malId). Sparse overrides: only what the user changed in the
 * player for that show is stored; everything else falls back to the global defaults. Pure.
 */
import type { PlaybackPrefs } from '@/utils/playbackPrefs';

/** Subtitle choice as a language/label (never a track index: track lists differ per stream). */
export type ShowSubtitlePref = { off: true } | { lang: string; label?: string };

export interface ShowPlaybackPrefs {
  subtitle?: ShowSubtitlePref;
  audio?: 'sub' | 'dub';
  speed?: number;
  /** Max height in px, 0 = Auto. */
  quality?: number;
  autoSkipIntro?: boolean;
}

export type ShowPlaybackMap = Record<string, ShowPlaybackPrefs>;

export interface ResolvedShowPlayback {
  speed: number;
  subtitlesDefault: boolean;
  /** Preferred subtitle language/label to pick first, or null (default/English rule). */
  subtitle: { lang: string; label?: string } | null;
  audio: 'sub' | 'dub';
  preferredQuality: number;
  autoSkipIntro: boolean;
}

/** Per field: the show's override when set, else the global default. */
export function resolveShowPlayback(
  global: PlaybackPrefs,
  preferSub: boolean,
  override?: ShowPlaybackPrefs | null
): ResolvedShowPlayback {
  const o = override ?? {};
  const sub = o.subtitle;
  return {
    speed: typeof o.speed === 'number' && o.speed > 0 ? o.speed : global.defaultSpeed,
    subtitlesDefault: sub ? !('off' in sub) : global.subtitlesDefault,
    subtitle: sub && 'lang' in sub ? { lang: sub.lang, ...(sub.label ? { label: sub.label } : {}) } : null,
    audio: o.audio ?? (preferSub ? 'sub' : 'dub'),
    preferredQuality: typeof o.quality === 'number' && o.quality >= 0 ? o.quality : global.preferredQuality,
    autoSkipIntro: typeof o.autoSkipIntro === 'boolean' ? o.autoSkipIntro : global.autoSkipIntro,
  };
}

/** Effective "prefer sub" for stream resolution (show audio override, else the global torrent pref). */
export function effectivePreferSub(globalPreferSub: boolean, override?: ShowPlaybackPrefs | null): boolean {
  if (override?.audio === 'sub') return true;
  if (override?.audio === 'dub') return false;
  return globalPreferSub;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Validate one show's prefs (persisted / backup data); null when nothing valid is left. */
export function cleanShowPlaybackPrefs(raw: unknown): ShowPlaybackPrefs | null {
  if (!isObj(raw)) return null;
  const out: ShowPlaybackPrefs = {};
  const sub = raw.subtitle;
  if (isObj(sub)) {
    if (sub.off === true) out.subtitle = { off: true };
    else if (typeof sub.lang === 'string' && (sub.lang || typeof sub.label === 'string')) {
      out.subtitle = { lang: sub.lang.slice(0, 40) };
      if (typeof sub.label === 'string' && sub.label) out.subtitle.label = sub.label.slice(0, 80);
    }
  }
  if (raw.audio === 'sub' || raw.audio === 'dub') out.audio = raw.audio;
  if (typeof raw.speed === 'number' && Number.isFinite(raw.speed) && raw.speed > 0 && raw.speed <= 4) out.speed = raw.speed;
  if (typeof raw.quality === 'number' && Number.isFinite(raw.quality) && raw.quality >= 0 && raw.quality <= 10000) {
    out.quality = Math.round(raw.quality);
  }
  if (typeof raw.autoSkipIntro === 'boolean') out.autoSkipIntro = raw.autoSkipIntro;
  return Object.keys(out).length ? out : null;
}

/** Validate a whole map (numeric malId keys only). */
export function cleanShowPlaybackMap(raw: unknown): ShowPlaybackMap {
  const out: ShowPlaybackMap = {};
  if (!isObj(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!/^\d+$/.test(k) || k === '0') continue;
    const p = cleanShowPlaybackPrefs(v);
    if (p) out[k] = p;
  }
  return out;
}

/** Apply a patch; an `undefined` value clears that field. Returns null when nothing is left. */
export function patchShowPlaybackPrefs(
  cur: ShowPlaybackPrefs | undefined,
  patch: Partial<Record<keyof ShowPlaybackPrefs, unknown>>
): ShowPlaybackPrefs | null {
  const next: Record<string, unknown> = { ...(cur ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  return cleanShowPlaybackPrefs(next);
}

/** Backup merge: union of both maps, this device's entry wins for a show present in both. */
export function mergeShowPlaybackMaps(local: ShowPlaybackMap | undefined, incoming: ShowPlaybackMap | undefined): ShowPlaybackMap {
  return { ...(incoming ?? {}), ...(local ?? {}) };
}

/** Normalized language code for matching ('eng' / 'en-US' / 'English' -> 'en'). */
function langKey(v?: string | null): string {
  const s = (v ?? '').trim().toLowerCase();
  if (!s) return '';
  if (/^(en|eng|english)\b/.test(s) || s.startsWith('en-')) return 'en';
  return s.split(/[-_\s]/)[0];
}

/**
 * Pick the subtitle option matching a saved preference: exact label first, then language.
 * Returns the option id, or null when nothing matches (caller falls back to its default rule).
 */
export function pickSubtitleForPref(
  options: { id: string; srclang: string; label: string }[],
  pref: { lang: string; label?: string } | null
): string | null {
  if (!pref || options.length === 0) return null;
  if (pref.label) {
    const byLabel = options.find((o) => o.label.trim().toLowerCase() === pref.label!.trim().toLowerCase());
    if (byLabel) return byLabel.id;
  }
  const want = langKey(pref.lang) || langKey(pref.label);
  if (!want) return null;
  const byLang = options.find((o) => langKey(o.srclang) === want) ?? options.find((o) => langKey(o.label) === want);
  return byLang?.id ?? null;
}

/** What to save when the user picks a subtitle option. */
export function subtitlePrefFromOption(option: { srclang: string; label: string } | null): ShowSubtitlePref {
  if (!option) return { off: true };
  return { lang: option.srclang || '', ...(option.label ? { label: option.label } : {}) };
}
