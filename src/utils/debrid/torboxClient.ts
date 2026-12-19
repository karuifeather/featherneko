/**
 * TorBox v1 REST API client.
 */

import axios, { AxiosError, AxiosInstance } from 'axios';
import { getTorboxApiBaseUrl } from '@/utils/streamingEnv';
import { executeDebridRequest, isAxiosLikeError } from '@/utils/debrid/http';
import {
  DebridClientError,
  type DebridResolvedStream,
  type DebridUserInfo,
} from '@/utils/debrid/types';
import { pickBestDebridVideoFile } from '@/utils/debrid/videoPick';

const DEFAULT_POLL_TIMEOUT_MS = 3 * 60 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 2000;

interface TorboxResponse<T> {
  success: boolean;
  detail?: string;
  error?: string;
  data?: T;
}

interface TorboxFile {
  id: number;
  name?: string;
  short_name?: string;
  size?: number;
}

interface TorboxTorrent {
  id: number;
  name?: string;
  download_present?: boolean;
  download_finished?: boolean;
  download_state?: string;
  files?: TorboxFile[];
}

function createClient(token: string): AxiosInstance {
  return axios.create({
    baseURL: getTorboxApiBaseUrl(),
    headers: {
      Authorization: `Bearer ${token}`,
    },
    timeout: 30000,
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseTorboxError(error: unknown): DebridClientError {
  if (error instanceof DebridClientError) return error;
  if (!isAxiosLikeError(error)) {
    const msg = error instanceof Error && error.message ? error.message : 'TorBox request failed';
    return new DebridClientError(msg, { provider: 'torbox', retriable: true });
  }
  const axiosErr = error as AxiosError<TorboxResponse<unknown>>;
  const status = axiosErr.response?.status;
  const body = axiosErr.response?.data;
  const msg = body?.detail || body?.error || axiosErr.message || 'TorBox request failed';
  const isAuthError = status === 401 || status === 403 || /invalid.*token|auth/i.test(msg);
  const retriable = status === 404 || /not_cached|stalled|dead|no.*seed|magnet/i.test(msg);

  return new DebridClientError(
    isAuthError
      ? 'Your TorBox API key is invalid or unauthorized. Check Settings.'
      : msg === 'Network Error'
        ? 'Cannot reach TorBox (api.torbox.app). Check your internet connection and try again.'
        : msg,
    { provider: 'torbox', status, retriable, isAuthError }
  );
}

function unwrap<T>(payload: TorboxResponse<T>): T {
  if (!payload.success || payload.data == null) {
    const msg = payload.detail || payload.error || 'TorBox request failed';
    throw new DebridClientError(msg, {
      provider: 'torbox',
      retriable: /not_cached|stalled|dead|magnet/i.test(msg),
    });
  }
  return payload.data;
}

export async function validateTorboxToken(token: string): Promise<DebridUserInfo> {
  try {
    const client = createClient(token);
    const data = await executeDebridRequest<
      TorboxResponse<{ email?: string; plan?: number; is_subscribed?: boolean }>
    >(client, 'torbox', {
      method: 'GET',
      url: '/user/me',
    });
    const user = unwrap(data);
    return {
      username: user.email || 'TorBox User',
      email: user.email,
      isPremium: Boolean(user.is_subscribed || (user.plan ?? 0) > 0),
    };
  } catch (err) {
    throw parseTorboxError(err);
  }
}

export async function resolveTorboxMagnet(
  token: string,
  magnet: string,
  options?: { timeoutMs?: number; intervalMs?: number; episodeNumber?: number }
): Promise<DebridResolvedStream> {
  const client = createClient(token);
  try {
    const form = new FormData();
    form.append('magnet', magnet);

    const createRes = await executeDebridRequest<TorboxResponse<{ torrent_id?: number }>>(
      client,
      'torbox',
      {
        method: 'POST',
        url: '/torrents/createtorrent',
        data: form,
      }
    );
    const created = unwrap(createRes);
    const torrentId = created.torrent_id;
    if (!torrentId) {
      throw new DebridClientError('TorBox did not return a torrent ID', {
        provider: 'torbox',
        retriable: true,
      });
    }

    const timeoutMs = options?.timeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
    const intervalMs = options?.intervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    const deadline = Date.now() + timeoutMs;

    let readyTorrent: TorboxTorrent | null = null;
    while (Date.now() < deadline) {
      const listRes = await executeDebridRequest<TorboxResponse<TorboxTorrent | TorboxTorrent[]>>(
        client,
        'torbox',
        {
          method: 'GET',
          url: '/torrents/mylist',
          params: { id: torrentId, bypass_cache: true },
        }
      );
      const raw = unwrap(listRes);
      const item = Array.isArray(raw) ? raw.find((t) => t.id === torrentId) ?? raw[0] : raw;

      if (item) {
        const state = (item.download_state || '').toLowerCase();
        if (
          item.download_present ||
          item.download_finished ||
          state === 'completed' ||
          state === 'cached' ||
          state === 'uploading' ||
          state === 'seeding'
        ) {
          readyTorrent = item;
          break;
        }
        if (state.includes('stalled') || state.includes('error') || state.includes('failed')) {
          throw new DebridClientError(`TorBox torrent failed (${item.download_state})`, {
            provider: 'torbox',
            retriable: true,
          });
        }
      }

      await sleep(intervalMs);
    }

    if (!readyTorrent) {
      throw new DebridClientError('Timed out waiting for TorBox torrent', {
        provider: 'torbox',
        retriable: true,
      });
    }

    const files = (readyTorrent.files ?? []).map((f) => ({
      id: f.id,
      path: f.name || f.short_name || '',
      bytes: Number(f.size ?? 0) || 0,
    }));

    const best = pickBestDebridVideoFile(files, options?.episodeNumber);
    if (!best) {
      throw new DebridClientError('This torrent has no playable video file', {
        provider: 'torbox',
        retriable: true,
      });
    }

    const dlRes = await executeDebridRequest<TorboxResponse<string>>(client, 'torbox', {
      method: 'GET',
      url: '/torrents/requestdl',
      params: {
        token,
        torrent_id: torrentId,
        file_id: best.id,
      },
    });
    const downloadUrl = unwrap(dlRes);
    if (typeof downloadUrl !== 'string' || !downloadUrl.startsWith('http')) {
      throw new DebridClientError('TorBox returned an invalid download URL', {
        provider: 'torbox',
        retriable: true,
      });
    }

    return { url: downloadUrl, filename: best.path };
  } catch (err) {
    throw parseTorboxError(err);
  }
}
