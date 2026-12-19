/**
 * Pure helpers for picking / listing stream qualities (no RN imports; unit-tested).
 */

/** Vertical resolution parsed from a quality label ("1080p", "Animegg · 720P"), or 0 if unknown. */
export function parseQualityHeight(label: string | null | undefined): number {
  if (!label) return 0;
  const m = /(\d{3,4})\s*p(?![a-z])/i.exec(label);
  if (m) return Number(m[1]);
  if (/\b4k\b/i.test(label)) return 2160;
  return 0;
}

/** Data saver never goes below this when a higher rendition exists. */
export const DATA_SAVER_MIN_HEIGHT = 480;

/**
 * Preference rank for a rendition height (lower sorts first).
 * - explicit `preferredHeight` (> 0): best at or below it, then the nearest above it.
 * - data saver: lowest at or above 480p, then the best below.
 * - otherwise: highest first.
 */
export function qualityRank(height: number, opts: { dataSaver: boolean; preferredHeight?: number }): number {
  const pref = opts.preferredHeight && opts.preferredHeight > 0 ? opts.preferredHeight : 0;
  if (pref > 0) return height <= pref ? pref - height : 1e6 + (height - pref);
  if (opts.dataSaver) return height >= DATA_SAVER_MIN_HEIGHT ? height - DATA_SAVER_MIN_HEIGHT : 1e6 + (DATA_SAVER_MIN_HEIGHT - height);
  return -height;
}

/**
 * Reorder sources so the preferred quality is first (see qualityRank). Stable; sources without a
 * parseable resolution (e.g. an adaptive HLS master) keep their slots, only the resolution-bearing
 * entries are permuted among themselves. Fallback (`selectedIndex + 1`) then walks the ladder.
 */
export function orderSourcesByQuality<T extends { quality?: string | null }>(
  sources: readonly T[],
  dataSaver: boolean,
  preferredHeight = 0
): T[] {
  const ranked = sources
    .map((s, i) => ({ s, i, h: parseQualityHeight(s.quality) }))
    .filter((x) => x.h > 0);
  if (ranked.length < 2) return [...sources];
  const slots = ranked.map((x) => x.i);
  const rk = (h: number) => qualityRank(h, { dataSaver, preferredHeight });
  const sorted = [...ranked].sort((a, b) => rk(a.h) - rk(b.h) || a.i - b.i);
  const out = [...sources];
  slots.forEach((slot, k) => {
    out[slot] = sorted[k].s;
  });
  return out;
}

/**
 * Initial HLS variant for a saved explicit preference; 'auto' when there is none
 * (adaptive bitrate already honours Auto / data saver reasonably).
 */
export function pickHlsVariantId(
  variants: readonly { id: string; height: number }[],
  preferredHeight: number
): string {
  if (!(preferredHeight > 0)) return 'auto';
  const withH = variants.filter((v) => v.height > 0);
  if (withH.length < 2) return 'auto';
  const best = [...withH].sort(
    (a, b) =>
      qualityRank(a.height, { dataSaver: false, preferredHeight }) -
      qualityRank(b.height, { dataSaver: false, preferredHeight })
  )[0];
  return best.id;
}

export interface QualityOption {
  id: string;
  label: string;
}

export const STREAM_OPTION_PREFIX = 'src:';
export const HLS_OPTION_PREFIX = 'hls:';
export const HLS_AUTO_OPTION_ID = 'hls:auto';

/**
 * Combined Quality list for the player settings sheet: every direct/HLS source the provider
 * returned plus, for the active HLS master, its Auto + variant renditions.
 */
export function buildQualityOptions(params: {
  streams: readonly { quality?: string | null; isM3U8?: boolean }[];
  activeStreamIndex: number;
  hlsVariants: readonly { id: string; label: string }[];
  /** Active HLS variant id, or 'auto' */
  activeHlsId: string;
}): { options: QualityOption[]; activeId: string } {
  const { streams, activeStreamIndex, hlsVariants, activeHlsId } = params;
  const options: QualityOption[] = [];
  let activeId = '';
  const expandHls = hlsVariants.length > 1;
  streams.forEach((s, i) => {
    if (i === activeStreamIndex && expandHls) {
      options.push({ id: HLS_AUTO_OPTION_ID, label: 'Auto' });
      for (const v of hlsVariants) options.push({ id: `${HLS_OPTION_PREFIX}${v.id}`, label: v.label });
      activeId = activeHlsId === 'auto' ? HLS_AUTO_OPTION_ID : `${HLS_OPTION_PREFIX}${activeHlsId}`;
      return;
    }
    const base = s.quality?.trim() || `Server ${i + 1}`;
    const label = s.isM3U8 && !parseQualityHeight(base) ? `${base} (HLS)` : base;
    options.push({ id: `${STREAM_OPTION_PREFIX}${i}`, label });
    if (i === activeStreamIndex) activeId = `${STREAM_OPTION_PREFIX}${i}`;
  });
  // Single stream that isn't in the list (e.g. debrid / torrent): only HLS variants.
  if (streams.length === 0 && expandHls) {
    options.push({ id: HLS_AUTO_OPTION_ID, label: 'Auto' });
    for (const v of hlsVariants) options.push({ id: `${HLS_OPTION_PREFIX}${v.id}`, label: v.label });
    activeId = activeHlsId === 'auto' ? HLS_AUTO_OPTION_ID : `${HLS_OPTION_PREFIX}${activeHlsId}`;
  }
  return { options, activeId };
}

export type ParsedQualityId =
  | { kind: 'stream'; index: number }
  | { kind: 'hls'; variantId: string }
  | null;

export function parseQualityOptionId(id: string): ParsedQualityId {
  if (id.startsWith(STREAM_OPTION_PREFIX)) {
    const index = Number(id.slice(STREAM_OPTION_PREFIX.length));
    return Number.isInteger(index) && index >= 0 ? { kind: 'stream', index } : null;
  }
  if (id === HLS_AUTO_OPTION_ID) return { kind: 'hls', variantId: 'auto' };
  if (id.startsWith(HLS_OPTION_PREFIX)) return { kind: 'hls', variantId: id.slice(HLS_OPTION_PREFIX.length) };
  return null;
}
