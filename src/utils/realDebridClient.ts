/**
 * Real-Debrid REST API client.
 *
 * Adds magnets, selects files, polls until cached, and unrestricts download links.
 * Used by the debrid streaming adapter (Phase 2).
 */

import axios, { AxiosError, AxiosInstance } from 'axios';
import { getRealDebridApiBaseUrl, isUsingRealDebridProxy } from '@/utils/streamingEnv';
import { executeDebridRequest, isAxiosLikeError } from '@/utils/debrid/http';
import { pickBestDebridVideoFile } from '@/utils/debrid/videoPick';

const DEFAULT_POLL_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 2000;

export type RDTorrentStatus =
  | 'magnet_error'
  | 'magnet_conversion'
  | 'waiting_files_selection'
  | 'queued'
  | 'downloading'
  | 'downloaded'
  | 'error'
  | 'virus'
  | 'compressing'
  | 'uploading'
  | 'dead';

export interface RDUser {
  id: number;
  username: string;
  email: string;
  points: number;
  locale: string;
  avatar: string;
  type: 'premium' | 'free';
  premium: number;
  expiration: string;
}

export interface RDTorrentFile {
  id: number;
  path: string;
  bytes: number;
  selected: 0 | 1;
}

export interface RDTorrent {
  id: string;
  filename: string;
  original_filename: string;
  hash: string;
  bytes: number;
  original_bytes: number;
  host: string;
  split: number;
  progress: number;
  status: RDTorrentStatus;
  added: string;
  files: RDTorrentFile[];
  links: string[];
  ended?: string;
  speed?: number;
  seeders?: number;
}

export interface RDAddMagnetResult {
  id: string;
  uri: string;
}

export interface RDUnrestrictedLink {
  id: string;
  filename: string;
  mimeType: string;
  filesize: number;
  link: string;
  host: string;
  chunks: number;
  crc: number;
  download: string;
  streamable: number;
}

export interface PollUntilReadyOptions {
  timeoutMs?: number;
  intervalMs?: number;
}

interface RDErrorBody {
  error?: string;
  error_code?: number;
}

export class RealDebridError extends Error {
  readonly status?: number;
  readonly errorCode?: number;

  constructor(message: string, status?: number, errorCode?: number) {
    super(message);
    this.name = 'RealDebridError';
    this.status = status;
    this.errorCode = errorCode;
  }
}

/** Real-Debrid API error_code for filename copyright filter (HTTP 451). */
export const RD_INFRINGING_ERROR_CODE = 35;

/** User-facing copy for common Real-Debrid failure modes. */
export const RD_USER_MESSAGES = {
  invalidToken:
    'Your Real-Debrid API token is invalid. Regenerate it at real-debrid.com/apitoken and update Settings.',
  serviceOverloaded:
    'Real-Debrid is temporarily overloaded. Wait a minute and try again.',
  magnetError:
    'This magnet link is invalid or expired. Choose a different torrent.',
  torrentDead:
    'This torrent has no seeders and cannot be downloaded. Pick another torrent.',
  noVideoFile:
    'This torrent has no playable video file. Try another release.',
  torrentFailed: 'Real-Debrid could not process this torrent. Try another release.',
  infringingFile:
    'Real-Debrid blocked this release (copyright filter). Pick another torrent — try a release without WEB-DL in the name.',
  infringingFileExhausted:
    'Real-Debrid blocked all tried releases. Open the torrent list and pick one without WEB-DL / CR WEB-DL in the title.',
} as const;

export function isRealDebridInfringingError(error: unknown): boolean {
  if (!(error instanceof RealDebridError)) return false;
  if (error.errorCode === RD_INFRINGING_ERROR_CODE) return true;
  if (error.status === 451) return true;
  return /infringing/i.test(error.message);
}

/** Errors where trying the next torrent from search results may succeed. */
export function isRetriableTorrentError(error: unknown): boolean {
  if (!(error instanceof RealDebridError)) return false;
  if (isRealDebridInfringingError(error)) return true;
  const msg = error.message;
  return (
    msg === RD_USER_MESSAGES.magnetError ||
    msg === RD_USER_MESSAGES.torrentDead ||
    msg === RD_USER_MESSAGES.torrentFailed ||
    msg === RD_USER_MESSAGES.noVideoFile ||
    /virus/i.test(msg)
  );
}

const BEARER_TOKEN_RE = /Bearer\s+[A-Za-z0-9._-]+/gi;
const LONG_TOKEN_RE = /\b[A-Za-z0-9]{32,}\b/g;

/** Strip API tokens before logging error text (never log Authorization values). */
export function redactSecretsForLog(text: string): string {
  return text.replace(BEARER_TOKEN_RE, 'Bearer [REDACTED]').replace(LONG_TOKEN_RE, '[REDACTED]');
}

/** Safe fields for dev logging — omits axios config/headers that may contain tokens. */
export function formatRealDebridErrorForLog(error: unknown): {
  name: string;
  message: string;
  status?: number;
  errorCode?: number;
} {
  if (error instanceof RealDebridError) {
    return {
      name: error.name,
      message: redactSecretsForLog(error.message),
      status: error.status,
      errorCode: error.errorCode,
    };
  }
  const message =
    error instanceof Error ? redactSecretsForLog(error.message) : redactSecretsForLog(String(error));
  return { name: 'Error', message };
}

function mapTorrentStatusMessage(status: RDTorrentStatus): string {
  switch (status) {
    case 'magnet_error':
      return RD_USER_MESSAGES.magnetError;
    case 'dead':
      return RD_USER_MESSAGES.torrentDead;
    case 'virus':
      return 'Real-Debrid blocked this torrent (virus scan). Try another release.';
    case 'error':
      return RD_USER_MESSAGES.torrentFailed;
    default:
      return `${RD_USER_MESSAGES.torrentFailed} (status: ${status})`;
  }
}

function createClient(token: string): AxiosInstance {
  return axios.create({
    baseURL: getRealDebridApiBaseUrl(),
    headers: {
      Authorization: `Bearer ${token}`,
    },
    timeout: 30000,
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseApiError(error: unknown): RealDebridError {
  if (error instanceof RealDebridError) return error;
  if (!isAxiosLikeError(error)) {
    const msg =
      error instanceof Error && error.message ? error.message : 'Real-Debrid request failed';
    return new RealDebridError(msg);
  }

  const axiosErr = error as AxiosError<RDErrorBody>;
  const status = axiosErr.response?.status;
  const body = axiosErr.response?.data;
  const apiMessage = typeof body?.error === 'string' ? body.error : undefined;
  const errorCode = typeof body?.error_code === 'number' ? body.error_code : undefined;

  if (status === 401) {
    return new RealDebridError(RD_USER_MESSAGES.invalidToken, status, errorCode);
  }

  if (
    errorCode === RD_INFRINGING_ERROR_CODE ||
    status === 451 ||
    apiMessage?.toLowerCase().includes('infringing')
  ) {
    return new RealDebridError(
      RD_USER_MESSAGES.infringingFile,
      status ?? 451,
      errorCode ?? RD_INFRINGING_ERROR_CODE
    );
  }

  if (status === 403) {
    return new RealDebridError(
      apiMessage ?? 'Real-Debrid permission denied (account locked or not premium)',
      status,
      errorCode
    );
  }

  if (status === 503) {
    return new RealDebridError(RD_USER_MESSAGES.serviceOverloaded, status, errorCode);
  }

  if (
    axiosErr.code === 'ERR_NETWORK' ||
    axiosErr.message === 'Network Error' ||
    (!status && axiosErr.message?.toLowerCase().includes('network'))
  ) {
    return new RealDebridError(
      isUsingRealDebridProxy()
        ? 'Cannot reach the local proxy. Run `npm run stream-proxy` in a terminal, then reload the app.'
        : 'Cannot reach Real-Debrid (api.real-debrid.com). Check your internet connection or VPN/DNS and try again.',
      undefined,
      errorCode
    );
  }

  if (apiMessage) {
    return new RealDebridError(apiMessage, status, errorCode);
  }

  if (axiosErr.message) {
    return new RealDebridError(axiosErr.message, status, errorCode);
  }

  return new RealDebridError('Real-Debrid request failed', status, errorCode);
}

async function rdRequest<T>(token: string, fn: (client: AxiosInstance) => Promise<T>): Promise<T> {
  try {
    return await fn(createClient(token));
  } catch (error) {
    throw parseApiError(error);
  }
}

function formBody(params: Record<string, string>): URLSearchParams {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    body.set(key, value);
  }
  return body;
}

const TERMINAL_ERROR_STATUSES: ReadonlySet<RDTorrentStatus> = new Set([
  'magnet_error',
  'error',
  'virus',
  'dead',
]);

/**
 * Pick the best video file from a torrent file list.
 * Prefers .mp4 over .mkv (expo-video on iOS often fails on MKV), then largest size.
 */
export function pickBestVideoFile(
  files: Pick<RDTorrentFile, 'id' | 'path' | 'bytes' | 'selected'>[],
  episodeNumber?: number
): RDTorrentFile | null {
  return pickBestDebridVideoFile(files as RDTorrentFile[], episodeNumber);
}

/** Build a magnet URI from a torrent info hash (btih). */
export function buildMagnetFromHash(hash: string, name?: string): string {
  const normalizedHash = hash.trim().toLowerCase();
  const base = `magnet:?xt=urn:btih:${normalizedHash}`;
  if (!name?.trim()) return base;
  return `${base}&dn=${encodeURIComponent(name.trim())}`;
}

export async function validateToken(token: string): Promise<RDUser> {
  return rdRequest(token, (client) =>
    executeDebridRequest<RDUser>(client, 'realdebrid', {
      method: 'GET',
      url: '/user',
    })
  );
}

export async function addMagnet(token: string, magnet: string): Promise<RDAddMagnetResult> {
  return rdRequest(token, (client) =>
    executeDebridRequest<RDAddMagnetResult>(client, 'realdebrid', {
      method: 'POST',
      url: '/torrents/addMagnet',
      data: formBody({ magnet }),
    })
  );
}

export async function selectFiles(
  token: string,
  torrentId: string,
  fileIds: string
): Promise<void> {
  await rdRequest(token, (client) =>
    executeDebridRequest(client, 'realdebrid', {
      method: 'POST',
      url: `/torrents/selectFiles/${torrentId}`,
      data: formBody({ files: fileIds }),
    })
  );
}

export async function getTorrentInfo(token: string, torrentId: string): Promise<RDTorrent> {
  return rdRequest(token, (client) =>
    executeDebridRequest<RDTorrent>(client, 'realdebrid', {
      method: 'GET',
      url: `/torrents/info/${torrentId}`,
    })
  );
}

export async function unrestrictLink(token: string, link: string): Promise<RDUnrestrictedLink> {
  return rdRequest(token, (client) =>
    executeDebridRequest<RDUnrestrictedLink>(client, 'realdebrid', {
      method: 'POST',
      url: '/unrestrict/link',
      data: formBody({ link }),
    })
  );
}

export async function pollUntilReady(
  token: string,
  torrentId: string,
  options: PollUntilReadyOptions = {}
): Promise<RDTorrent> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const info = await getTorrentInfo(token, torrentId);

    if (info.status === 'downloaded') {
      return info;
    }

    if (TERMINAL_ERROR_STATUSES.has(info.status)) {
      throw new RealDebridError(mapTorrentStatusMessage(info.status));
    }

    await sleep(intervalMs);
  }

  throw new RealDebridError(
    `Timed out waiting for torrent ${torrentId} to reach downloaded status`
  );
}
