/**
 * P2P (in-app torrent, Android only) downloads, pure JS on top of the unmodified native engine.
 *
 * The native LocalServer module starts a torrent and serves the selected file at a loopback URL
 * (`http://127.0.0.1:<port>/torrent/stream/<hash>/<fileIndex>`, Range → 206). A download is
 * therefore: resolve the torrent like playback does (search with the user's torrent prefs, so
 * min seeders apply → prepare → pick the episode file → start stream), then copy that URL into
 * the download folder with an expo-file-system download task, resuming with `Range` from the
 * partial file's length after a stall / pause / restart.
 *
 * Native constraints (android/ is unversioned and not modified):
 * - one active torrent: preparing a torrent stops every other one, so P2P playback started during a
 *   download (or a download started during P2P playback) interrupts the other side;
 * - the server waits up to 45 s per piece, then closes the socket (client: truncated body);
 * - libtorrent keeps its own copy of the file while it is copied: about 2× the size on disk.
 */
import { DownloadTask, File, type DownloadTaskOptions } from 'expo-file-system';
import { buildCandidateTorrents, type RealDebridAdapterPrefs } from '@/utils/adapters/realDebridAdapter';
import { pickBestDebridVideoFile } from '@/utils/debrid/videoPick';
import {
  ensureLocalServerStarted,
  getLocalTorrentStatus,
  isLocalServerAvailable,
  pauseLocalTorrent,
  prepareLocalTorrent,
  startLocalTorrentStream,
  stopLocalTorrent,
  type LocalTorrentMetadata,
  type LocalTorrentStatus,
  type LocalTorrentStreamInfo,
} from '@/utils/localServer';
import type { TorrentResult } from '@/utils/torrent/types';
import { videoFileNameFor } from '@/downloads/paths';

export const MAX_TORRENT_CANDIDATES = 3;
/** Whole resolve (search + peers/metadata for up to MAX_TORRENT_CANDIDATES torrents). */
export const TORRENT_RESOLVE_TIMEOUT_MS = 150_000;
/** Consecutive transfer attempts without a single new byte before giving up. */
export const MAX_TORRENT_STALLS = 3;

export const P2P_UNSUPPORTED_MESSAGE =
  'P2P downloads need the Android app with the built-in torrent server. Switch to Debrid or Direct streaming to download.';
export const P2P_SERVER_DOWN_MESSAGE = 'The in-app torrent server is not running. Restart the app and retry.';
export const P2P_NO_PEERS_MESSAGE =
  'No seeders responded for this episode. Retry later, lower the minimum seeders, or use Debrid.';
export const P2P_KEEP_OPEN_NOTE = 'P2P downloads: keep the app open. Watching via P2P interrupts them.';

/** Failure with a message meant for the user. */
export class TorrentDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TorrentDownloadError';
  }
}

/** The torrent + file a download copies. A partial file only resumes against the same pin. */
export interface TorrentPin {
  hash: string;
  magnet: string;
  fileIndex: number;
  fileSize: number;
  fileName: string;
}

export interface TorrentBridge {
  isAvailable(): boolean;
  ensureServer(): Promise<{ origin: string } | null>;
  prepare(magnet: string): Promise<LocalTorrentMetadata>;
  start(magnet: string, fileIndex: number): Promise<LocalTorrentStreamInfo>;
  status(hash: string): Promise<LocalTorrentStatus | null>;
  pause(hash: string): Promise<void>;
  stop(hash: string, deleteFiles: boolean): Promise<void>;
}

export const nativeTorrentBridge: TorrentBridge = {
  isAvailable: isLocalServerAvailable,
  ensureServer: () => ensureLocalServerStarted(),
  prepare: prepareLocalTorrent,
  start: startLocalTorrentStream,
  status: getLocalTorrentStatus,
  pause: pauseLocalTorrent,
  stop: stopLocalTorrent,
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

export function hashOf(magnetOrHash: string): string {
  const m = /urn:btih:([a-z0-9]+)/i.exec(magnetOrHash);
  return (m ? m[1] : magnetOrHash).trim().toLowerCase();
}

/** Entry file named after the torrent's real file (fansub releases are mostly .mkv). */
export function torrentEntryFileName(fileName: string): string {
  return videoFileNameFor(fileName || 'video.mkv');
}

/**
 * Byte offset to resume a partial file at: only when it was copied from the same torrent file
 * (same hash, index and size); 0 = start over (delete the partial first).
 */
export function torrentResumeOffset(
  prev:
    | {
        torrentHash?: string;
        torrentFileIndex?: number;
        torrentFileSize?: number;
      }
    | null
    | undefined,
  pin: Pick<TorrentPin, 'hash' | 'fileIndex' | 'fileSize'>,
  partialBytes: number,
): number {
  if (!prev?.torrentHash || !(partialBytes > 0)) return 0;
  if (hashOf(prev.torrentHash) !== hashOf(pin.hash)) return 0;
  if (prev.torrentFileIndex !== pin.fileIndex || prev.torrentFileSize !== pin.fileSize) return 0;
  return partialBytes > pin.fileSize ? 0 : partialBytes;
}

/** Free space needed for the rest: the copy plus libtorrent's own copy of the same bytes. */
export function torrentSpaceNeeded(fileSize: number, offset: number): number {
  return Math.max(0, fileSize - offset) * 2;
}

/** After a failed attempt: keep going while bytes still arrive, give up after repeated stalls. */
export function nextStallCount(stalls: number, bytesBefore: number, bytesAfter: number): number {
  return bytesAfter > bytesBefore ? 0 : stalls + 1;
}

export function stalledMessage(progress: number): string {
  const pct = Math.max(0, Math.min(99, Math.floor(progress * 100)));
  return `The torrent stalled (not enough seeders)${pct > 0 ? ` at ${pct}%` : ''}. Retry continues where it stopped.`;
}

/** User-facing text for native / search errors raised while resolving a torrent. */
export function torrentErrorMessage(e: unknown): string {
  if (e instanceof TorrentDownloadError) return e.message;
  const msg = e instanceof Error ? e.message : String(e ?? '');
  if (/only available in the native android app/i.test(msg)) return P2P_UNSUPPORTED_MESSAGE;
  if (/timed out waiting for (torrent peers|piece)|seeders|stalled swarm/i.test(msg)) return P2P_NO_PEERS_MESSAGE;
  if (/no torrents/i.test(msg)) return 'No torrents found for this episode (check the minimum seeders setting).';
  if (/no playable video file/i.test(msg)) return 'This torrent has no playable video file for the episode.';
  return msg || 'P2P download failed.';
}

export function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(onTimeout()), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

// ---------------------------------------------------------------------------------------------
// Resolve (same steps as LocalTorrentAdapter, plus the magnet / file the download is pinned to)

export interface ResolveTorrentInput {
  malId: number;
  episodeNumber: number;
  /** Pinned torrent from an earlier attempt / the player: tried first. */
  torrentHash?: string;
  magnet?: string;
  titleRomaji?: string;
  titleEnglish?: string;
  dub?: boolean;
  torrentPrefs?: RealDebridAdapterPrefs;
}

export interface ResolvedTorrentStream {
  url: string;
  pin: TorrentPin;
}

type FindCandidates = (
  animeId: string,
  episodeNumber: number,
  prefs: RealDebridAdapterPrefs,
  options: {
    magnet?: string;
    torrentHash?: string;
    titleRomaji?: string;
    titleEnglish?: string;
    dub?: boolean;
  },
) => Promise<TorrentResult[]>;

export async function resolveTorrentStream(
  input: ResolveTorrentInput,
  bridge: TorrentBridge = nativeTorrentBridge,
  findCandidates: FindCandidates = buildCandidateTorrents,
  timeoutMs = TORRENT_RESOLVE_TIMEOUT_MS,
): Promise<ResolvedTorrentStream> {
  if (!bridge.isAvailable()) throw new TorrentDownloadError(P2P_UNSUPPORTED_MESSAGE);
  const server = await bridge.ensureServer().catch(() => null);
  if (!server) throw new TorrentDownloadError(P2P_SERVER_DOWN_MESSAGE);

  let current: string | null = null;
  let timedOut = false;
  const run = async (): Promise<ResolvedTorrentStream> => {
    const candidates = await findCandidates(
      input.torrentHash || String(input.malId),
      input.episodeNumber,
      { ...input.torrentPrefs, penalizeRdBlocked: false },
      {
        magnet: input.magnet,
        torrentHash: input.torrentHash,
        titleRomaji: input.titleRomaji,
        titleEnglish: input.titleEnglish,
        dub: input.dub,
      },
    );
    if (!candidates.length) throw new Error('No torrents available for this episode.');
    let lastError: unknown = null;
    for (const t of candidates.slice(0, MAX_TORRENT_CANDIDATES)) {
      if (timedOut) break;
      current = t.magnet;
      try {
        const meta = await bridge.prepare(t.magnet);
        const picked = pickBestDebridVideoFile(meta.files, input.episodeNumber);
        if (!picked) throw new Error('This torrent has no playable video file.');
        const stream = await bridge.start(t.magnet, picked.index);
        return {
          url: stream.streamUrl,
          pin: {
            hash: hashOf(stream.infoHash || meta.infoHash || t.hash),
            magnet: t.magnet,
            fileIndex: stream.fileIndex ?? picked.index,
            fileSize: stream.fileSize || picked.bytes,
            fileName: stream.fileName || picked.name,
          },
        };
      } catch (e) {
        lastError = e;
      }
    }
    throw lastError ?? new Error('Could not start the torrent.');
  };

  try {
    return await withTimeout(run(), timeoutMs, () => {
      timedOut = true;
      return new TorrentDownloadError(P2P_NO_PEERS_MESSAGE);
    });
  } catch (e) {
    // The native prepare keeps waiting for peers after a JS timeout: drop that torrent.
    if (timedOut && current) await bridge.stop(current, true).catch(() => {});
    throw new TorrentDownloadError(torrentErrorMessage(e));
  }
}

// ---------------------------------------------------------------------------------------------
// Transfer

/** Minimal task surface (expo DownloadTask) so tests can fake it. */
export interface TransferTask {
  /** Resolves with the file (done) or null (paused). */
  run(): Promise<unknown | null>;
  pause(): void;
  cancel(): void;
}

export type CreateTransferTask = (
  url: string,
  fileUri: string,
  offset: number,
  options: Pick<DownloadTaskOptions, 'onProgress'>,
) => TransferTask;

/**
 * expo-file-system task: fresh download at offset 0, else a restored task with `resumeData` = the
 * byte offset (the Android DownloadTask format: resume sends `Range: bytes=<offset>-` and appends
 * on 206). Restoring with the current loopback URL (the port may change after a restart) is what
 * makes resume work without the original task.
 */
export const createExpoTransferTask: CreateTransferTask = (url, fileUri, offset, options) => {
  const opts: DownloadTaskOptions = { ...options, sessionType: 'foreground' };
  if (offset > 0) {
    const task = DownloadTask.fromSavable({ url, fileUri, isDirectory: false, resumeData: String(offset) }, opts);
    return {
      run: () => task.resumeAsync(),
      pause: () => task.pause(),
      cancel: () => task.cancel(),
    };
  }
  const task = File.createDownloadTask(url, new File(fileUri), opts);
  return {
    run: () => task.downloadAsync(),
    pause: () => task.pause(),
    cancel: () => task.cancel(),
  };
};

export interface TorrentTransferDeps {
  createTask?: CreateTransferTask;
  bridge?: TorrentBridge;
  /** Current size of the partial file (0 when missing). */
  partialBytes: () => number;
  /** Delete the partial file (restart from zero). */
  resetPartial: () => void;
  /** Why the job is stopping, if it is (set by pause / cancel). */
  stopReason: () => 'pause' | 'cancel' | undefined;
  /** Exposes the running task so pause / cancel can reach it. */
  onTask: (task: TransferTask | undefined) => void;
  onProgress: (bytesWritten: number, totalBytes: number) => void;
  /** Free bytes (NaN when unknown). */
  availableSpace: () => number;
  hasEnoughSpace: (available: number, required: number) => boolean;
}

export type TorrentTransferOutcome = { state: 'done'; bytes: number } | { state: 'paused' };

/**
 * Copy the loopback stream to `fileUri`, resuming from `offset`. Retries in place while bytes keep
 * arriving (the server drops the connection after a 45 s piece wait); fails after
 * MAX_TORRENT_STALLS attempts without progress, or right away when the torrent was stopped
 * (another torrent took the single native slot).
 */
export async function transferTorrentFile(
  url: string,
  fileUri: string,
  pin: TorrentPin,
  offset: number,
  deps: TorrentTransferDeps,
): Promise<TorrentTransferOutcome> {
  const createTask = deps.createTask ?? createExpoTransferTask;
  const bridge = deps.bridge ?? nativeTorrentBridge;
  if (offset <= 0) deps.resetPartial();
  if (!deps.hasEnoughSpace(deps.availableSpace(), torrentSpaceNeeded(pin.fileSize, offset))) {
    throw new TorrentDownloadError(
      'Not enough free storage: P2P downloads need about twice the episode size while downloading.',
    );
  }
  let at = offset;
  let stalls = 0;
  for (;;) {
    // Paused / cancelled between attempts (no task to stop then).
    const stopping = deps.stopReason();
    if (stopping === 'pause') return { state: 'paused' };
    if (stopping === 'cancel') throw new Error('Cancelled');
    if (at >= pin.fileSize) return { state: 'done', bytes: deps.partialBytes() };
    const task = createTask(url, fileUri, at, {
      onProgress: ({ bytesWritten }) => deps.onProgress(bytesWritten, pin.fileSize),
    });
    deps.onTask(task);
    let failure: unknown = null;
    try {
      const file = await task.run();
      if (file === null) return { state: 'paused' };
    } catch (e) {
      failure = e;
    } finally {
      deps.onTask(undefined);
    }
    const reason = deps.stopReason();
    if (reason === 'pause') return { state: 'paused' };
    if (reason === 'cancel') throw failure ?? new Error('Cancelled');
    const now = deps.partialBytes();
    // A dropped connection can end "successfully" with a short file: never accept it as done.
    if (!failure && now >= pin.fileSize) return { state: 'done', bytes: now };
    if (now > pin.fileSize) {
      deps.resetPartial();
      throw new TorrentDownloadError('The downloaded file is larger than the torrent file. Retry to start over.');
    }
    const status = await bridge.status(pin.hash).catch(() => null);
    if (!status) {
      throw new TorrentDownloadError(
        'The torrent was stopped (another P2P stream started?). Retry to continue where it stopped.',
      );
    }
    // Re-select the file: resumes the torrent if P2P playback of the same hash paused it on exit.
    await bridge.start(pin.magnet, pin.fileIndex).catch(() => {});
    stalls = nextStallCount(stalls, at, now);
    if (stalls >= MAX_TORRENT_STALLS) throw new TorrentDownloadError(stalledMessage(now / pin.fileSize));
    at = now;
  }
}
