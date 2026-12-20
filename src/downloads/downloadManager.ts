/**
 * Offline download manager (foreground, resumable, at most MAX_CONCURRENT_DOWNLOADS at once).
 *
 * Records (redux `downloads`) store how to resolve the stream, not its URL: the stream is resolved
 * right before a transfer starts, again on resume, and again once when the link is rejected
 * (403 / expired). MP4 / debrid files use expo-file-system download tasks (pause keeps resume
 * data); HLS downloads segments and writes a local playlist (see hlsDownloader; iOS refuses
 * AES-128). P2P (Android) copies the in-app torrent server's loopback stream (see torrentDownload).
 */
import { Platform } from 'react-native';
import { DownloadTask, File, type DownloadPauseState } from 'expo-file-system';
import store from '@/state/store';
import { removeDownload, updateDownload, upsertDownload } from '@/state/downloadsSlice';
import type { DebridProviderId } from '@/utils/debrid/types';
import type { DirectProviderId } from '@/utils/direct/types';
import type { StreamResult } from '@/utils/streamingApi';
import { buildStreamingApi, resolveActiveEngine } from '@/utils/streamingSetup';
import { getDebridToken, getKuhiApiBaseUrl } from '@/utils/streamingEnv';
import { mergePlaybackPrefs } from '@/utils/playbackPrefs';
import { effectivePreferSub } from '@/utils/showPlaybackPrefs';
import { searchTorrentsForEpisode } from '@/utils/torrent/search';
import type { TorrentSearchPrefs } from '@/utils/torrent/types';
import { buildLastWorkingKey, getLastWorking } from '@/utils/lastWorkingStream';
import { ensureLocalServerStarted } from '@/utils/localServer';
import { DIRECT_UA } from '@/utils/direct/http';
import { dirNameFor, downloadIdFor, subtitleFileName, videoFileNameFor } from '@/downloads/paths';
import {
  hasEnoughSpace,
  NOT_AVAILABLE_MESSAGE,
  pickDownloadSource,
  pickDownloadsToStart,
  shouldReResolve,
} from '@/downloads/queue';
import { UnsupportedHlsError } from '@/downloads/hlsPlaylist';
import { downloadHls } from '@/downloads/hlsDownloader';
import {
  nativeTorrentBridge,
  P2P_UNSUPPORTED_MESSAGE,
  resolveTorrentStream,
  torrentEntryFileName,
  torrentResumeOffset,
  TorrentDownloadError,
  transferTorrentFile,
  type TorrentPin,
  type TransferTask,
} from '@/downloads/torrentDownload';
import {
  availableSpace,
  deleteDownloadDir,
  deleteFile,
  downloadFile,
  ensureDownloadDir,
  fileSize,
  readJson,
  writeJson,
} from '@/downloads/storage';
import type {
  DownloadKind,
  DownloadRecord,
  DownloadResolveInfo,
  DownloadedSubtitle,
} from '@/downloads/types';
import { getDisplayTitle } from '@/utils/displayTitle';

const PAUSE_FILE = 'pause.json';
const MAX_SUBTITLES = 6;
const PROGRESS_THROTTLE_MS = 700;

export function isDownloadsSupported(): boolean {
  return Platform.OS === 'android' || Platform.OS === 'ios';
}

class NotAvailableError extends Error {}
class OutOfSpaceError extends Error {}

interface RunningJob {
  abort: AbortController;
  task?: DownloadTask;
  /** P2P: the running loopback copy, and the torrent to stop when the job ends. */
  transfer?: TransferTask;
  torrentHash?: string;
  /** Why the job is being stopped (set before aborting). */
  stop?: 'pause' | 'cancel';
  spaceError?: boolean;
}

const running = new Map<string, RunningJob>();
/** MP4 tasks paused in this session (resume without re-requesting). */
const pausedTasks = new Map<string, DownloadTask>();
const lastProgressAt = new Map<string, number>();

function getRecord(id: string): DownloadRecord | null {
  return store.getState().downloads?.items?.[id] ?? null;
}

function patch(id: string, p: Partial<DownloadRecord>) {
  if (!getRecord(id)) return;
  store.dispatch(updateDownload({ id, patch: p }));
}

function progressPatch(id: string, p: Partial<DownloadRecord>, force = false) {
  const now = Date.now();
  if (!force && now - (lastProgressAt.get(id) ?? 0) < PROGRESS_THROTTLE_MS) return;
  lastProgressAt.set(id, now);
  patch(id, p);
}

function settingsSnapshot() {
  const s = store.getState().settings;
  const debridProvider: DebridProviderId = s?.debridProvider ?? 'realdebrid';
  const debridToken = getDebridToken(debridProvider, s?.debridTokens, s?.realDebridApiToken ?? '');
  return {
    settings: s,
    debridProvider,
    debridToken,
    kuhiApiUrl: getKuhiApiBaseUrl(s?.kuhiApiUrl),
    hasUserKuhiUrl: Boolean(s?.kuhiApiUrl?.trim()),
  };
}

// ---------------------------------------------------------------------------------------------
// Enqueue

export interface EnqueueAnime {
  idMal?: number | null;
  id?: number | null;
  title?: { romaji?: string | null; english?: string | null; userPreferred?: string | null } | null;
  coverImage?: { large?: string | null; extraLarge?: string | null; medium?: string | null } | null;
  format?: string | null;
  status?: string | null;
  episodes?: number | null;
  seasonYear?: number | null;
}

export interface EnqueueInput {
  anime: EnqueueAnime;
  episodeNumber: number;
  episodeTitle?: string | null;
  /** Debrid: the torrent currently playing for this episode, when known. */
  torrent?: { hash: string; magnet: string } | null;
  /** Queued by auto-download (see src/downloads/autoDownload). */
  auto?: boolean;
}

function engineFor(snap: ReturnType<typeof settingsSnapshot>) {
  return resolveActiveEngine({
    streamingMode: snap.settings?.streamingMode,
    effectiveDebridToken: snap.debridToken,
    hasUserKuhiUrl: snap.hasUserKuhiUrl,
  });
}

/** Engine a new download would use right now (from Settings). */
export function currentDownloadEngine() {
  return engineFor(settingsSnapshot());
}

export type EnqueueResult = { ok: true } | { ok: false; message: string };

export function enqueueDownload(input: EnqueueInput): EnqueueResult {
  if (!isDownloadsSupported()) return { ok: false, message: 'Downloads are only available in the mobile app.' };
  const malId = Number(input.anime.idMal ?? 0);
  if (!malId || !input.episodeNumber) return { ok: false, message: 'Episode details are missing.' };

  const snap = settingsSnapshot();
  const engine = engineFor(snap);
  if (engine === 'torrent' && !nativeTorrentBridge.isAvailable()) {
    return { ok: false, message: P2P_UNSUPPORTED_MESSAGE };
  }
  if (!hasEnoughSpace(availableSpace())) {
    return { ok: false, message: 'Not enough free storage for a download.' };
  }

  const id = downloadIdFor(malId, input.episodeNumber);
  const existing = getRecord(id);
  if (existing && existing.status !== 'failed') return { ok: true };

  const s = snap.settings;
  // Per-show audio / quality (remembered in the player) win over the global defaults.
  const showPrefs = s?.showPlayback?.[String(malId)];
  const globalQuality = mergePlaybackPrefs(s?.playback).preferredQuality;
  const preferredQuality = typeof showPrefs?.quality === 'number' ? showPrefs.quality : globalQuality;
  const directPref = s?.directPrefs?.preferredProvider;
  const resolve: DownloadResolveInfo = {
    malId,
    anilistId: input.anime.id ?? undefined,
    episodeNumber: input.episodeNumber,
    engine,
    debridProvider: engine === 'debrid' ? snap.debridProvider : undefined,
    provider: engine === 'direct' && directPref && directPref !== 'auto' ? directPref : undefined,
    quality: preferredQuality > 0 ? `${preferredQuality}p` : undefined,
    dub: !effectivePreferSub(s?.torrentPrefs?.preferSub ?? true, showPrefs),
    torrentHash: input.torrent?.hash,
    magnet: input.torrent?.magnet,
    titleRomaji: input.anime.title?.romaji ?? undefined,
    titleEnglish: input.anime.title?.english ?? undefined,
    format: input.anime.format ?? undefined,
    status: input.anime.status ?? undefined,
    episodes: input.anime.episodes ?? undefined,
    seasonYear: input.anime.seasonYear ?? undefined,
  };
  const now = Date.now();
  if (existing) deleteDownloadDir(existing.dirName);
  store.dispatch(
    upsertDownload({
      id,
      malId,
      episodeNumber: input.episodeNumber,
      animeTitle: getDisplayTitle(input.anime.title, 'english', `Anime ${malId}`),
      animeTitleEnglish: input.anime.title?.english || undefined,
      animeTitleRomaji: input.anime.title?.romaji || undefined,
      episodeTitle: input.episodeTitle ?? undefined,
      coverImage:
        input.anime.coverImage?.large ?? input.anime.coverImage?.extraLarge ?? input.anime.coverImage?.medium ?? undefined,
      status: 'queued',
      resolve,
      dirName: dirNameFor(id),
      bytesWritten: 0,
      totalBytes: 0,
      progress: 0,
      ...(input.auto ? { auto: true as const } : {}),
      createdAt: now,
      updatedAt: now,
    })
  );
  pump();
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------
// Controls

export function pauseDownload(id: string): void {
  const job = running.get(id);
  if (job) {
    job.stop = 'pause';
    if (job.transfer) {
      try {
        job.transfer.pause();
      } catch {
        job.abort.abort();
      }
    } else if (job.task && job.task.state === 'active') {
      try {
        job.task.pause();
      } catch {
        job.abort.abort();
      }
    } else {
      job.abort.abort();
    }
  }
  patch(id, { status: 'paused' });
}

export function resumeDownload(id: string): void {
  const rec = getRecord(id);
  if (!rec || rec.status === 'completed' || running.has(id)) return;
  patch(id, { status: 'queued', error: undefined });
  pump();
}

/** Cancel an unfinished download or delete a finished one (files + record). */
export function deleteDownload(id: string): void {
  const rec = getRecord(id);
  const job = running.get(id);
  if (job) {
    job.stop = 'cancel';
    job.abort.abort();
    try {
      job.task?.cancel();
      job.transfer?.cancel();
    } catch {
      /* ignore */
    }
  }
  const paused = pausedTasks.get(id);
  if (paused) {
    try {
      paused.cancel();
    } catch {
      /* ignore */
    }
    pausedTasks.delete(id);
  }
  // A paused P2P download keeps libtorrent's cache for a fast resume: free it.
  if (!job && rec?.resolve.engine === 'torrent' && rec.resolve.torrentHash && rec.status !== 'completed') {
    void nativeTorrentBridge.stop(rec.resolve.torrentHash, true);
  }
  if (rec) deleteDownloadDir(rec.dirName);
  store.dispatch(removeDownload(id));
  lastProgressAt.delete(id);
}

let initialized = false;
/** Start queued downloads left from a previous session (idempotent; call after rehydration). */
export function initDownloads(): void {
  if (initialized || !isDownloadsSupported()) return;
  initialized = true;
  pump();
}

export function isDownloadRunning(id: string): boolean {
  return running.has(id);
}

function pump(): void {
  if (!isDownloadsSupported()) return;
  const items = Object.values(store.getState().downloads?.items ?? {});
  for (const id of pickDownloadsToStart(items, new Set(running.keys()))) {
    void runJob(id);
  }
}

// ---------------------------------------------------------------------------------------------
// Resolution

interface ResolvedDownload {
  url: string;
  kind: DownloadKind;
  headers: Record<string, string>;
  subtitles: StreamResult['subtitles'];
  resolvePatch: Partial<DownloadResolveInfo>;
}

function cleanHeaders(
  h: Record<string, string | undefined> | null | undefined,
  defaultUa = false
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h ?? {})) if (typeof v === 'string' && v) out[k] = v;
  // Streaming goes through the proxy, which sends a browser UA; match it (CDNs block okhttp/x).
  if (defaultUa && !Object.keys(out).some((k) => k.toLowerCase() === 'user-agent')) out['User-Agent'] = DIRECT_UA;
  return out;
}

async function findTorrent(r: DownloadResolveInfo, debridProvider: DebridProviderId) {
  if (r.torrentHash && r.magnet) return { hash: r.torrentHash, magnet: r.magnet };
  const audio = r.dub ? 'dub' : 'sub';
  const saved = await getLastWorking(
    buildLastWorkingKey({ kind: 'torrent', animeKey: `${r.malId}|${debridProvider}`, episode: r.episodeNumber, audio })
  ).catch(() => null);
  if (saved?.kind === 'torrent') return { hash: saved.torrent.hash, magnet: saved.torrent.magnet };
  const prefs = store.getState().settings?.torrentPrefs;
  const ranked = await searchTorrentsForEpisode(
    { titleRomaji: r.titleRomaji, titleEnglish: r.titleEnglish, episodeNum: r.episodeNumber, dub: r.dub },
    { ...(prefs as unknown as TorrentSearchPrefs), penalizeRdBlocked: debridProvider === 'realdebrid' }
  );
  const best = ranked[0];
  if (!best) throw new Error('No torrents found for this episode.');
  return { hash: best.hash, magnet: best.magnet };
}

async function resolveStream(rec: DownloadRecord): Promise<ResolvedDownload> {
  const r = rec.resolve;
  const snap = settingsSnapshot();
  const s = snap.settings;
  const debridProvider = r.debridProvider ?? snap.debridProvider;
  const debridToken = getDebridToken(debridProvider, s?.debridTokens, s?.realDebridApiToken ?? '');
  const directProvider = (r.provider ?? s?.directPrefs?.preferredProvider ?? 'auto') as DirectProviderId | 'auto';
  const api = buildStreamingApi({
    engine: r.engine,
    debridProvider,
    debridToken,
    torrentPrefs: s?.torrentPrefs,
    enabledDirectProviders: s?.directPrefs?.enabledProviders,
    preferredDirectProvider: directProvider,
    kuhiApiUrl: snap.kuhiApiUrl,
  });
  if (!api) throw new Error('This streaming source is not configured anymore. Check Settings.');
  if (Platform.OS === 'android') await ensureLocalServerStarted().catch(() => {});

  let result: StreamResult;
  const resolvePatch: Partial<DownloadResolveInfo> = {};
  if (r.engine === 'debrid') {
    const torrent = await findTorrent(r, debridProvider);
    resolvePatch.torrentHash = torrent.hash;
    resolvePatch.magnet = torrent.magnet;
    resolvePatch.debridProvider = debridProvider;
    result = await api.fetchStream(torrent.hash, r.episodeNumber, {
      magnet: torrent.magnet,
      torrentHash: torrent.hash,
      titleRomaji: r.titleRomaji,
      titleEnglish: r.titleEnglish,
      dub: r.dub,
    });
  } else {
    result = await api.fetchStream(String(r.anilistId || r.malId), r.episodeNumber, {
      anilistId: r.anilistId,
      malId: r.malId,
      titleRomaji: r.titleRomaji,
      titleEnglish: r.titleEnglish,
      dub: r.dub,
      format: r.format,
      status: r.status,
      episodes: r.episodes,
      seasonYear: r.seasonYear,
      directProvider,
    });
    if (r.engine === 'direct' && result.providerId) resolvePatch.provider = result.providerId;
  }
  const pick = pickDownloadSource(result.sources ?? [], Platform.OS, r.quality);
  if (!pick) throw new NotAvailableError(NOT_AVAILABLE_MESSAGE);
  // Keep the preferred quality for HLS variant selection when the source label is just 'auto'.
  if (/\d{3,4}p?/i.test(pick.source.quality ?? '')) resolvePatch.quality = pick.source.quality;
  return {
    url: pick.source.url,
    kind: pick.kind,
    headers: cleanHeaders(pick.source.headers ?? result.headers, true),
    subtitles: result.subtitles,
    resolvePatch,
  };
}

// ---------------------------------------------------------------------------------------------
// Transfers

type TransferOutcome = { state: 'done'; entryFile: string; bytes: number } | { state: 'paused' };

interface SavedPause extends DownloadPauseState {
  entryFile: string;
}

function mp4Options(id: string, job: RunningJob, headers?: Record<string, string>) {
  let spaceChecked = false;
  return {
    headers,
    sessionType: 'foreground' as const,
    onProgress: ({ bytesWritten, totalBytes }: { bytesWritten: number; totalBytes: number }) => {
      if (!spaceChecked && totalBytes > 0) {
        spaceChecked = true;
        if (!hasEnoughSpace(availableSpace() + bytesWritten, totalBytes - bytesWritten)) {
          job.spaceError = true;
          try {
            job.task?.cancel();
          } catch {
            /* ignore */
          }
          return;
        }
      }
      progressPatch(id, {
        bytesWritten,
        totalBytes,
        progress: totalBytes > 0 ? Math.min(1, bytesWritten / totalBytes) : 0,
      });
    },
  };
}

async function driveTask(
  rec: DownloadRecord,
  job: RunningJob,
  task: DownloadTask,
  entryFile: string,
  resume: boolean
): Promise<TransferOutcome> {
  job.task = task;
  pausedTasks.delete(rec.id);
  const file = resume ? await task.resumeAsync() : await task.downloadAsync();
  if (file === null) {
    // Paused: keep the task for this session and its resume data for after a restart.
    pausedTasks.set(rec.id, task);
    try {
      writeJson(rec.dirName, PAUSE_FILE, { ...task.savable(), entryFile } satisfies SavedPause);
    } catch {
      /* resume data unavailable: a later resume restarts */
    }
    return { state: 'paused' };
  }
  deleteFile(rec.dirName, PAUSE_FILE);
  return { state: 'done', entryFile, bytes: fileSize(rec.dirName, entryFile) };
}

/** Continue a paused MP4 transfer without re-resolving; null when there is nothing to resume. */
async function tryResumeMp4(rec: DownloadRecord, job: RunningJob): Promise<TransferOutcome | null> {
  const inSession = pausedTasks.get(rec.id);
  const saved = readJson<SavedPause>(rec.dirName, PAUSE_FILE);
  if (!saved?.entryFile) return null;
  let task: DownloadTask;
  try {
    task =
      inSession && inSession.state === 'paused'
        ? inSession
        : DownloadTask.fromSavable(saved, mp4Options(rec.id, job));
  } catch {
    return null;
  }
  if (inSession && inSession !== task) pausedTasks.delete(rec.id);
  // In-session tasks keep their own progress callback; restored ones got a fresh one above.
  return driveTask(rec, job, task, saved.entryFile, true);
}

async function startMp4(rec: DownloadRecord, job: RunningJob, resolved: ResolvedDownload): Promise<TransferOutcome> {
  const entryFile = videoFileNameFor(resolved.url);
  ensureDownloadDir(rec.dirName);
  deleteFile(rec.dirName, entryFile);
  deleteFile(rec.dirName, PAUSE_FILE);
  pausedTasks.get(rec.id)?.cancel();
  pausedTasks.delete(rec.id);
  const task = File.createDownloadTask(
    resolved.url,
    downloadFile(rec.dirName, entryFile),
    mp4Options(rec.id, job, resolved.headers)
  );
  return driveTask(rec, job, task, entryFile, false);
}

async function startHls(rec: DownloadRecord, job: RunningJob, resolved: ResolvedDownload): Promise<TransferOutcome> {
  try {
    const res = await downloadHls({
      url: resolved.url,
      headers: resolved.headers,
      quality: rec.resolve.quality,
      dirName: rec.dirName,
      signal: job.abort.signal,
      // iOS (AVPlayer, unverified on device): clear streams only; AES-128 keys as local files may
      // not load, so those are refused with a clear message. Android keeps ExoPlayer behavior.
      plan: Platform.OS === 'ios' ? { allowAes128: false, mediaSegmentNames: true } : undefined,
      onProgress: ({ done, total, bytes }) =>
        progressPatch(rec.id, { bytesWritten: bytes, totalBytes: 0, progress: total > 0 ? done / total : 0 }),
    });
    return { state: 'done', entryFile: res.entryFile, bytes: res.bytes };
  } catch (e) {
    if (job.abort.signal.aborted && job.stop === 'pause') return { state: 'paused' };
    throw e;
  }
}

async function downloadSubtitles(rec: DownloadRecord, subs: StreamResult['subtitles']): Promise<DownloadedSubtitle[]> {
  const out: DownloadedSubtitle[] = [];
  const list = (subs ?? []).filter((s) => /^https?:\/\//i.test(s.url)).slice(0, MAX_SUBTITLES);
  for (let i = 0; i < list.length; i++) {
    const sub = list[i];
    const file = subtitleFileName(i, sub.url, sub.format);
    try {
      await File.downloadFileAsync(sub.url, downloadFile(rec.dirName, file), {
        headers: cleanHeaders(sub.headers, true),
        idempotent: true,
      });
      out.push({ file, label: sub.label, srclang: sub.srclang, format: sub.format, default: sub.default });
    } catch {
      /* subtitles are best-effort */
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// P2P

/** Resolve the torrent (pinned one first), then copy its loopback stream, resuming the partial file. */
async function runTorrentJob(id: string, job: RunningJob): Promise<TransferOutcome | null> {
  patch(id, { status: 'resolving', error: undefined });
  const rec = getRecord(id);
  if (!rec) return null;
  const r = rec.resolve;
  let keepTorrent = false;
  try {
    const { url, pin } = await resolveTorrentStream({
      malId: r.malId,
      episodeNumber: r.episodeNumber,
      torrentHash: r.torrentHash,
      magnet: r.magnet,
      titleRomaji: r.titleRomaji,
      titleEnglish: r.titleEnglish,
      dub: r.dub,
      torrentPrefs: store.getState().settings?.torrentPrefs,
    });
    job.torrentHash = pin.hash;
    if (job.stop || !getRecord(id)) {
      keepTorrent = job.stop === 'pause';
      return job.stop === 'pause' ? { state: 'paused' } : null;
    }
    const entryFile = torrentEntryFileName(pin.fileName);
    ensureDownloadDir(rec.dirName);
    if (rec.entryFile && rec.entryFile !== entryFile) deleteFile(rec.dirName, rec.entryFile);
    const offset = torrentResumeOffset(r, pin, fileSize(rec.dirName, entryFile));
    patch(id, {
      status: 'downloading',
      kind: 'mp4',
      entryFile,
      totalBytes: pin.fileSize,
      bytesWritten: offset,
      progress: pin.fileSize > 0 ? offset / pin.fileSize : 0,
      resolve: { ...r, ...torrentResolvePatch(pin) },
    });
    const outcome = await transferTorrentFile(url, downloadFile(rec.dirName, entryFile).uri, pin, offset, {
      partialBytes: () => fileSize(rec.dirName, entryFile),
      resetPartial: () => deleteFile(rec.dirName, entryFile),
      stopReason: () => job.stop,
      onTask: (t) => {
        job.transfer = t;
      },
      onProgress: (bytesWritten, totalBytes) =>
        progressPatch(id, {
          bytesWritten,
          totalBytes,
          progress: totalBytes > 0 ? Math.min(1, bytesWritten / totalBytes) : 0,
        }),
      availableSpace,
      hasEnoughSpace,
    });
    if (outcome.state === 'paused') {
      keepTorrent = true;
      return outcome;
    }
    return { state: 'done', entryFile, bytes: outcome.bytes };
  } catch (e) {
    keepTorrent = job.stop === 'pause';
    throw e;
  } finally {
    // Paused: keep libtorrent's pieces for a quick resume. Otherwise free the torrent + its cache.
    const hash = job.torrentHash;
    if (hash) void (keepTorrent ? nativeTorrentBridge.pause(hash) : nativeTorrentBridge.stop(hash, true));
  }
}

function torrentResolvePatch(pin: TorrentPin): Partial<DownloadResolveInfo> {
  return {
    torrentHash: pin.hash,
    magnet: pin.magnet,
    torrentFileIndex: pin.fileIndex,
    torrentFileSize: pin.fileSize,
    quality: 'P2P',
  };
}

function errorMessage(e: unknown): string {
  if (e instanceof TorrentDownloadError) return e.message;
  if (e instanceof NotAvailableError || e instanceof UnsupportedHlsError) return e.message || NOT_AVAILABLE_MESSAGE;
  if (e instanceof OutOfSpaceError) return e.message;
  const msg = e instanceof Error ? e.message : '';
  if (/network|timeout|failed to connect|unable to resolve host/i.test(msg)) return 'Network error. Check your connection and retry.';
  return msg || 'Download failed.';
}

async function runJob(id: string): Promise<void> {
  const initial = getRecord(id);
  if (!initial || running.has(id)) return;
  const job: RunningJob = { abort: new AbortController() };
  running.set(id, job);
  try {
    let outcome: TransferOutcome | null = null;

    if (initial.resolve.engine === 'torrent') {
      outcome = await runTorrentJob(id, job);
      if (!outcome) return;
    } else if (initial.kind === 'mp4') {
      patch(id, { status: 'downloading', error: undefined });
      try {
        outcome = await tryResumeMp4(initial, job);
      } catch {
        if (job.stop) return;
        if (job.spaceError) throw new OutOfSpaceError('Not enough free storage to finish this download.');
        outcome = null; // stale link / resume data: resolve again and restart below
      }
    }

    for (let attempt = 0; !outcome; attempt++) {
      patch(id, { status: 'resolving', error: undefined });
      const rec = getRecord(id);
      if (!rec) return;
      const resolved = await resolveStream(rec);
      if (job.stop || !getRecord(id)) return;
      patch(id, { status: 'downloading', kind: resolved.kind, resolve: { ...rec.resolve, ...resolved.resolvePatch } });
      const current = getRecord(id)!;
      try {
        if (resolved.kind === 'mp4') {
          // Before the video: a paused MP4 may later resume without resolving (no subtitle list then).
          ensureDownloadDir(current.dirName);
          if (resolved.subtitles?.length) patch(id, { subtitles: await downloadSubtitles(current, resolved.subtitles) });
          if (job.stop) return;
          outcome = await startMp4(current, job, resolved);
        } else {
          // HLS may wipe the folder when the encode changed, so subtitles come after the segments.
          outcome = await startHls(current, job, resolved);
          if (outcome.state === 'done' && resolved.subtitles?.length) {
            patch(id, { subtitles: await downloadSubtitles(current, resolved.subtitles) });
          }
        }
      } catch (e) {
        if (job.stop) return;
        if (job.spaceError) throw new OutOfSpaceError('Not enough free storage to finish this download.');
        // Expired / forbidden link: resolve once more before giving up.
        if (attempt === 0 && shouldReResolve(e)) continue;
        throw e;
      }
    }

    if (outcome.state === 'paused') {
      if (getRecord(id)) patch(id, { status: 'paused' });
      return;
    }
    progressPatch(
      id,
      { status: 'completed', entryFile: outcome.entryFile, bytesWritten: outcome.bytes, totalBytes: outcome.bytes, progress: 1 },
      true
    );
  } catch (e) {
    if (job.stop === 'cancel') return;
    if (job.stop === 'pause') {
      patch(id, { status: 'paused' });
      return;
    }
    if (__DEV__) console.warn('[Downloads] failed', id, e);
    patch(id, { status: 'failed', error: errorMessage(e) });
  } finally {
    running.delete(id);
    if (job.stop === 'cancel') deleteDownloadDir(initial.dirName);
    pump();
  }
}
