/**
 * Score and rank torrents for a target episode.
 */

import type { TorrentQualityFilter } from '@/utils/torrent/types';
import type { TorrentResult } from '@/utils/torrent/types';

export interface TorrentRankPrefs {
  minSeeders?: number;
  preferSub?: boolean;
  qualityFilter?: TorrentQualityFilter;
  excludeBatch?: boolean;
  penalizeRdBlocked?: boolean;
  targetTitles?: string[];
}

const BATCH_PATTERN =
  /\b(batch|complete|full season|season pack|dual audio|bd batch|dvd batch)\b/i;
const RANGE_PATTERN = /\b\d{1,3}\s*-\s*\d{1,3}\b/;

/** Real-Debrid filename filter often blocks these release tags (error_code 35). */
const RD_BLOCKED_TITLE_PATTERN =
  /\b(WEB[- ]?DL|WEB[- ]?Rip|WEBDL|AMZN|CR\.WEB|CR WEB[- ]?DL|DSNP|NF\.WEB|HMAX)\b/i;

export function isLikelyRdBlockedRelease(title: string): boolean {
  return RD_BLOCKED_TITLE_PATTERN.test(title);
}

const QUALITY_ORDER: TorrentQualityFilter[] = ['any', '480p', '720p', '1080p', '2160p'];

/** Extract episode numbers hinted in a torrent title (S01E05, - 05, Episode 5, etc.). */
export function extractEpisodeHints(title: string): number[] {
  const hints: number[] = [];
  const patterns = [
    /\bS\d{1,2}E(\d{1,3})\b/i,
    /\bSeason\s*\d+\s*Episode\s*(\d{1,3})\b/i,
    /\bEpisode\s*(\d{1,3})\b/i,
    /\bEp\.?\s*(\d{1,3})\b/i,
    /-\s*(\d{2,3})(?:\s|\.|\[|v\d|$)/i,
    /\s(\d{2,3})(?:\s*v\d|\s*\[|\s*\.mkv|\s*\.mp4|\s*$)/i,
  ];

  for (const pattern of patterns) {
    const match = title.match(pattern);
    if (!match) continue;
    const num = parseInt(match[1], 10);
    if (!Number.isNaN(num) && num > 0 && num < 2000) hints.push(num);
  }

  return [...new Set(hints)];
}

export function detectTorrentQuality(title: string): TorrentQualityFilter | null {
  if (/\b2160p\b|\b4k\b|\buhd\b/i.test(title)) return '2160p';
  if (/\b1080p\b|\b1080i\b/i.test(title)) return '1080p';
  if (/\b720p\b/i.test(title)) return '720p';
  if (/\b480p\b|\bSD\b/i.test(title)) return '480p';
  return null;
}

function qualityMeetsFilter(detected: TorrentQualityFilter | null, filter: TorrentQualityFilter): boolean {
  if (filter === 'any') return true;
  if (!detected) return true;
  const detectedIdx = QUALITY_ORDER.indexOf(detected);
  const filterIdx = QUALITY_ORDER.indexOf(filter);
  return detectedIdx >= filterIdx;
}

function qualityScore(title: string, filter: TorrentQualityFilter | undefined): number {
  if (!filter || filter === 'any') return 0;
  const detected = detectTorrentQuality(title);
  if (!detected) return -5;
  if (detected === filter) return 80;
  const detectedIdx = QUALITY_ORDER.indexOf(detected);
  const filterIdx = QUALITY_ORDER.indexOf(filter);
  if (detectedIdx > filterIdx) return 40;
  if (detectedIdx < filterIdx) return -60;
  return 0;
}

function isBatchTorrent(title: string): boolean {
  return BATCH_PATTERN.test(title) || RANGE_PATTERN.test(title);
}

export function extractSeasonNumber(title: string): number | null {
  if (!title) return null;
  const patterns = [
    /\bS0?([1-9]\d?)(?:E\d{1,3}|\b)/i,
    /\bSeason\s*([1-9]\d?)\b/i,
    /\b([1-9]\d?)(?:st|nd|rd|th)\s+Season\b/i,
  ];
  for (const pattern of patterns) {
    const m = title.match(pattern);
    if (m?.[1]) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n >= 1 && n <= 20) return n;
    }
  }
  return null;
}

function resolveTargetSeason(targetTitles?: string[]): number {
  if (!targetTitles?.length) return 1;
  for (const t of targetTitles) {
    const s = extractSeasonNumber(t);
    if (s != null && s >= 2) return s;
  }
  return 1;
}

function seasonMatchScore(torrentTitle: string, targetSeason: number): number {
  const detected = extractSeasonNumber(torrentTitle);
  if (targetSeason === 1) {
    if (detected != null && detected >= 2) return -1500;
    return 0;
  }
  if (detected === targetSeason) return 400;
  if (detected != null && detected !== targetSeason) return -1500;
  return -300;
}

function dubScore(title: string, preferSub: boolean | undefined): number {
  const isDub = /\bdub\b/i.test(title);
  if (preferSub === false) return isDub ? 20 : -10;
  if (isDub) return -20;
  return 0;
}

/** Rank torrents for a single episode; highest score first. */
export function rankTorrentsForEpisode(
  results: TorrentResult[],
  episodeNum: number,
  prefs: TorrentRankPrefs = {}
): TorrentResult[] {
  const minSeeders = prefs.minSeeders ?? 1;
  const qualityFilter = prefs.qualityFilter ?? 'any';
  const targetSeason = resolveTargetSeason(prefs.targetTitles);

  return results
    .filter((r) => r.seeders < 0 || r.seeders >= minSeeders)
    .filter((r) => !prefs.excludeBatch || !isBatchTorrent(r.title))
    .filter((r) => qualityMeetsFilter(detectTorrentQuality(r.title), qualityFilter))
    .map((torrent) => {
      let score = torrent.seeders;
      const hints = extractEpisodeHints(torrent.title);

      if (hints.includes(episodeNum)) score += 1000;
      else if (hints.length > 0) score -= 500;
      else score -= 50;

      if (isBatchTorrent(torrent.title)) score -= 200;
      score += dubScore(torrent.title, prefs.preferSub);
      score += qualityScore(torrent.title, qualityFilter);
      score += seasonMatchScore(torrent.title, targetSeason);

      if (/\.mp4\b/i.test(torrent.title)) score += 15;
      if (prefs.penalizeRdBlocked !== false && isLikelyRdBlockedRelease(torrent.title)) {
        score -= 250;
      }

      return { torrent, score };
    })
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.torrent);
}
