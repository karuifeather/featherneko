/**
 * Pure HLS helpers for offline downloads: pick a variant and turn a remote media playlist into a
 * download plan plus a local playlist whose segment / key / init URIs are relative file names
 * (resolved by the player against the local playlist's file:// location).
 */
import { resolvePlaylistUrl, type HlsVariant } from '@/components/player/hlsQuality';
import { extensionFromUrl } from '@/downloads/paths';

export type HlsResourceKind = 'segment' | 'key' | 'map';

export interface HlsResource {
  url: string;
  /** Local file name (relative to the download folder). */
  name: string;
  kind: HlsResourceKind;
}

export interface LocalHlsPlan {
  resources: HlsResource[];
  /** Local media playlist text. */
  playlist: string;
  segmentCount: number;
  /** Sum of EXTINF durations (seconds). */
  totalDuration: number;
}

export class UnsupportedHlsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedHlsError';
  }
}

/** Low-latency HLS tags that point at partial segments; meaningless for a finished local copy. */
const DROPPED_TAGS = [
  '#EXT-X-PART:',
  '#EXT-X-PART-INF',
  '#EXT-X-PRELOAD-HINT',
  '#EXT-X-RENDITION-REPORT',
  '#EXT-X-SERVER-CONTROL',
  '#EXT-X-SKIP',
];

function attr(line: string, name: string): string | undefined {
  const re = new RegExp(`(?:^|[:,])${name}=("([^"]*)"|[^,]*)`, 'i');
  const m = re.exec(line);
  if (!m) return undefined;
  return m[2] ?? m[1];
}

/** Master playlists with separate audio renditions would download as silent video. */
export function masterHasExternalAudio(masterText: string): boolean {
  return masterText
    .split(/\r?\n/)
    .some((l) => /^#EXT-X-MEDIA:/i.test(l.trim()) && /TYPE=AUDIO/i.test(l) && /URI="/i.test(l));
}

function heightOf(quality: string | undefined): number | null {
  const m = /(\d{3,4})p?/i.exec(quality ?? '');
  return m ? Number(m[1]) : null;
}

/** Variant matching `quality` (e.g. '720p'); else the best at or below it; else the best overall. */
export function pickVariant(variants: HlsVariant[], quality?: string): HlsVariant | null {
  if (!variants.length) return null;
  const h = heightOf(quality);
  if (h == null) return variants[0];
  const exact = variants.find((v) => v.height === h);
  if (exact) return exact;
  const below = variants.find((v) => v.height > 0 && v.height <= h);
  return below ?? variants[variants.length - 1];
}

export interface LocalHlsPlanOptions {
  /**
   * Keep AES-128 streams (key downloaded next to the segments, referenced by a relative URI).
   * Default true (Android / ExoPlayer plays them). iOS passes false: AVPlayer is not known to load
   * an EXT-X-KEY from a file:// URI (unverified on device), so encrypted streams are refused there.
   */
  allowAes128?: boolean;
  /**
   * Name segments with a real media extension (.ts / .m4s) even when the CDN disguises them
   * (.jpg, .png, .html…). iOS only: AVPlayer may pick the parser from a file:// extension, while
   * ExoPlayer sniffs content (Android keeps the original names).
   */
  mediaSegmentNames?: boolean;
}

export const IOS_AES_HLS_MESSAGE = 'Encrypted (AES-128) HLS streams cannot be downloaded on iOS yet.';

const MEDIA_SEGMENT_EXTS = ['ts', 'm4s', 'mp4', 'm4v', 'm4a', 'aac', 'mp3', 'ac3', 'ec3', 'cmfv', 'cmfa', 'vtt', 'webvtt'];

/** Build the download plan for a media playlist fetched from `baseUrl`. */
export function buildLocalHlsPlan(text: string, baseUrl: string, options: LocalHlsPlanOptions = {}): LocalHlsPlan {
  const allowAes128 = options.allowAes128 ?? true;
  const hasMap = /#EXT-X-MAP:/i.test(text ?? '');
  if (!text || !/#EXTINF/i.test(text)) {
    throw new UnsupportedHlsError('Not an HLS media playlist.');
  }
  if (text.includes('#EXT-X-STREAM-INF')) {
    throw new UnsupportedHlsError('Expected a media playlist, got a master playlist.');
  }
  const byUrl = new Map<string, HlsResource>();
  const resources: HlsResource[] = [];
  let segIdx = 0;
  let keyIdx = 0;
  let mapIdx = 0;
  let segmentCount = 0;
  let totalDuration = 0;
  let hasEndList = false;

  const register = (url: string, kind: HlsResourceKind): HlsResource => {
    const existing = byUrl.get(url);
    if (existing) return existing;
    let name: string;
    if (kind === 'segment') {
      segIdx += 1;
      let ext = extensionFromUrl(url, 'ts');
      if (options.mediaSegmentNames && !MEDIA_SEGMENT_EXTS.includes(ext)) ext = hasMap ? 'm4s' : 'ts';
      name = `seg_${String(segIdx).padStart(5, '0')}.${ext}`;
    } else if (kind === 'key') {
      name = `key_${keyIdx++}.key`;
    } else {
      name = `init_${mapIdx++}.${extensionFromUrl(url, 'mp4')}`;
    }
    const res: HlsResource = { url, name, kind };
    byUrl.set(url, res);
    resources.push(res);
    return res;
  };

  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const upper = line.toUpperCase();
      if (DROPPED_TAGS.some((t) => upper.startsWith(t))) continue;
      if (upper.startsWith('#EXT-X-ENDLIST')) hasEndList = true;
      if (upper.startsWith('#EXTINF:')) {
        const d = parseFloat(line.slice('#EXTINF:'.length));
        if (Number.isFinite(d)) totalDuration += d;
      }
      if (upper.startsWith('#EXT-X-KEY:')) {
        const method = (attr(line, 'METHOD') ?? '').toUpperCase();
        if (method === 'NONE') {
          out.push(line);
          continue;
        }
        const keyFormat = attr(line, 'KEYFORMAT');
        if (method !== 'AES-128' || (keyFormat && keyFormat.toLowerCase() !== 'identity')) {
          throw new UnsupportedHlsError('This stream is DRM-protected and cannot be downloaded.');
        }
        if (!allowAes128) throw new UnsupportedHlsError(IOS_AES_HLS_MESSAGE);
      }
      if (upper.startsWith('#EXT-X-KEY:') || upper.startsWith('#EXT-X-MAP:')) {
        const kind: HlsResourceKind = upper.startsWith('#EXT-X-KEY:') ? 'key' : 'map';
        out.push(
          line.replace(/URI="([^"]+)"/i, (_m, uri: string) => {
            const res = register(resolvePlaylistUrl(uri, baseUrl), kind);
            return `URI="${res.name}"`;
          })
        );
        continue;
      }
      out.push(line);
      continue;
    }
    const res = register(resolvePlaylistUrl(line, baseUrl), 'segment');
    segmentCount += 1;
    out.push(res.name);
  }
  if (segmentCount === 0) throw new UnsupportedHlsError('Playlist has no segments.');
  // A local copy is always complete: without ENDLIST players would treat it as live.
  if (!hasEndList) out.push('#EXT-X-ENDLIST');
  return { resources, playlist: `${out.join('\n')}\n`, segmentCount, totalDuration };
}

/** Same encode as before (safe to keep already-downloaded segments) when shape matches. */
export function isSamePlanShape(
  prev: { segmentCount: number; totalDuration: number } | null | undefined,
  next: { segmentCount: number; totalDuration: number }
): boolean {
  if (!prev) return false;
  return prev.segmentCount === next.segmentCount && Math.abs(prev.totalDuration - next.totalDuration) < 1;
}
