/**
 * Shared video file selector across P2P torrent and debrid streaming.
 * Supports episode matching inside batch packs and prefers .mp4 / .mkv, then largest size.
 */

import { extractEpisodeHints } from '@/utils/torrentMatcher';

const VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.avi', '.webm', '.mov', '.m4v'];
const PREFERRED_VIDEO_EXTENSIONS = ['.mp4', '.mkv'];
const EXTRAS_RE = /\b(ncop|nced|op\d*|ed\d*|pv|trailer|preview|menu|creditless|specials?)\b/i;

export interface DebridVideoCandidate {
  path: string;
  bytes: number;
}

export function getVideoExtension(path: string): string {
  const lower = path.toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot === -1) return '';
  return lower.slice(dot);
}

export function isVideoPath(path: string): boolean {
  return VIDEO_EXTENSIONS.includes(getVideoExtension(path));
}

function fileBasename(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] ?? path;
}

function fileMatchesEpisode(path: string, episodeNumber: number): boolean {
  const base = fileBasename(path);
  const hints = extractEpisodeHints(base);
  if (hints.includes(episodeNumber)) return true;

  // Fallback for bare numbered batch files like "05.mkv", "E05.mp4", "Show_05_1080p.mkv"
  const stem = base.replace(/\.[^.]+$/, '');
  const bareMatch = stem.match(/^(?:E|Ep\.?\s*)?0*(\d{1,3})(?:v\d)?$/i);
  if (bareMatch && parseInt(bareMatch[1], 10) === episodeNumber) return true;

  const padded2 = String(episodeNumber).padStart(2, '0');
  const padded3 = String(episodeNumber).padStart(3, '0');
  const tokenRe = new RegExp(`(?:^|[\\s._\\[-])(?:E|Ep)?(?:${episodeNumber}|${padded2}|${padded3})(?:v\\d)?(?:[\\s._\\]-]|$)`, 'i');
  const withoutTech = stem.replace(/\b(?:480|720|1080|2160)p\b|\b(?:x|h)26[45]\b|\b10bit\b/gi, ' ');
  return tokenRe.test(withoutTech);
}

export function pickBestDebridVideoFile<T extends DebridVideoCandidate>(
  files: T[],
  episodeNumber?: number
): T | null {
  if (!files.length) return null;

  const videoFiles = files.filter((file) => isVideoPath(file.path));
  if (!videoFiles.length) return null;

  let pool = videoFiles;
  if (videoFiles.length > 1) {
    const nonExtras = videoFiles.filter((file) => !EXTRAS_RE.test(fileBasename(file.path)));
    if (nonExtras.length > 0) {
      pool = nonExtras;
    }
    if (episodeNumber != null && episodeNumber > 0) {
      const epMatches = pool.filter((file) => fileMatchesEpisode(file.path, episodeNumber));
      if (epMatches.length > 0) {
        pool = epMatches;
      }
    }
  }

  const mp4Files = pool.filter((file) => getVideoExtension(file.path) === '.mp4');
  if (mp4Files.length) {
    return mp4Files.reduce((best, file) => (file.bytes > best.bytes ? file : best));
  }

  const preferred = pool.filter((file) =>
    PREFERRED_VIDEO_EXTENSIONS.includes(getVideoExtension(file.path))
  );
  const finalPool = preferred.length ? preferred : pool;

  return finalPool.reduce((best, file) => (file.bytes > best.bytes ? file : best));
}
