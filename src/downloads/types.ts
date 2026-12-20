/**
 * Offline downloads: persisted records. A record stores how to re-resolve the stream (engine,
 * provider, torrent, titles), never the stream URL itself: provider/debrid URLs expire.
 */
import type { ActiveEngine } from '@/utils/streamingSetup';
import type { DebridProviderId } from '@/utils/debrid/types';

export type DownloadStatus = 'queued' | 'resolving' | 'downloading' | 'paused' | 'completed' | 'failed';

export type DownloadKind = 'mp4' | 'hls';

/** Everything needed to resolve the stream again without the anime object. */
export interface DownloadResolveInfo {
  malId: number;
  anilistId?: number;
  episodeNumber: number;
  /** 'torrent' = in-app P2P (Android only): the loopback stream of the local torrent server is copied. */
  engine: ActiveEngine;
  debridProvider?: DebridProviderId;
  /** Concrete direct provider that served the stream (re-resolve targets it, not 'auto'). */
  provider?: string;
  /** Quality label of the source that was picked (e.g. '1080p'). */
  quality?: string;
  dub: boolean;
  /** Debrid / P2P: the torrent the file comes from. */
  torrentHash?: string;
  magnet?: string;
  /** P2P: file picked inside the torrent (a partial file only resumes against the same one). */
  torrentFileIndex?: number;
  torrentFileSize?: number;
  titleRomaji?: string;
  titleEnglish?: string;
  format?: string;
  status?: string;
  episodes?: number;
  seasonYear?: number;
}

export interface DownloadedSubtitle {
  /** File name inside the download folder (relative). */
  file: string;
  label: string;
  srclang: string;
  format?: string;
  default?: boolean;
}

export interface DownloadRecord {
  id: string;
  malId: number;
  episodeNumber: number;
  animeTitle: string;
  /** Both languages (older records only have animeTitle); resolve with getDisplayTitle(). */
  animeTitleEnglish?: string;
  animeTitleRomaji?: string;
  episodeTitle?: string;
  coverImage?: string;
  status: DownloadStatus;
  kind?: DownloadKind;
  resolve: DownloadResolveInfo;
  /** Folder under `<documents>/downloads/` (relative: the iOS container path changes on updates). */
  dirName: string;
  /** Playable entry file inside `dirName` (video file or local m3u8), set once known. */
  entryFile?: string;
  subtitles?: DownloadedSubtitle[];
  bytesWritten: number;
  /** -1 / 0 when unknown. */
  totalBytes: number;
  /** 0..1 */
  progress: number;
  error?: string;
  /** Queued by "Auto-download next episode" (counts toward its cap; may be auto-deleted once watched). */
  auto?: true;
  createdAt: number;
  updatedAt: number;
}

export interface DownloadsState {
  items: Record<string, DownloadRecord>;
}
