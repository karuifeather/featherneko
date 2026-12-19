/**
 * HLS master-playlist parsing for the quality picker.
 * expo-video cannot select a video track, so we list variants ourselves and
 * swap the source URL (preserving playback position).
 */

export interface HlsVariant {
  id: string;
  label: string;
  url: string;
  height: number;
  bandwidth: number;
}

export const AUTO_QUALITY_ID = 'auto';

/** Resolve a (possibly relative) playlist reference against the master URL. */
export function resolvePlaylistUrl(ref: string, baseUrl: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) return ref;
  const m = baseUrl.match(/^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)([^?#]*)/i);
  if (!m) return ref;
  const [, origin, path] = m;
  if (ref.startsWith('//')) return `${origin.split('//')[0]}${ref}`;
  if (ref.startsWith('/')) return origin + ref;
  const dir = path.slice(0, path.lastIndexOf('/') + 1) || '/';
  const segs: string[] = [];
  for (const s of (dir + ref).split('/')) {
    if (s === '..') segs.pop();
    else if (s !== '.') segs.push(s);
  }
  return origin + segs.join('/');
}

/** Returns variants sorted best-first; empty when the text is not a master playlist. */
export function parseMasterPlaylist(text: string, baseUrl: string): HlsVariant[] {
  if (!text || !text.includes('#EXT-X-STREAM-INF')) return [];
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const byHeight = new Map<number, HlsVariant>();
  const noHeight: HlsVariant[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
    const attrs = line.slice('#EXT-X-STREAM-INF:'.length);
    let j = i + 1;
    while (j < lines.length && (lines[j] === '' || lines[j].startsWith('#'))) j++;
    const uri = lines[j];
    if (!uri) continue;
    const bw = Number(/(?:^|,)BANDWIDTH=(\d+)/i.exec(attrs)?.[1] ?? 0);
    const res = /RESOLUTION=(\d+)x(\d+)/i.exec(attrs);
    const height = res ? Number(res[2]) : 0;
    const url = resolvePlaylistUrl(uri, baseUrl);
    const label = height > 0 ? `${height}p` : bw > 0 ? `${Math.round(bw / 1000)} kbps` : 'Variant';
    const v: HlsVariant = { id: url, label, url, height, bandwidth: bw };
    if (height > 0) {
      const prev = byHeight.get(height);
      if (!prev || bw > prev.bandwidth) byHeight.set(height, v);
    } else {
      noHeight.push(v);
    }
  }
  const all = [...byHeight.values(), ...noHeight];
  all.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
  return all;
}
