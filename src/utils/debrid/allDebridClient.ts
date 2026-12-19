/**
 * AllDebrid v4/v4.1 REST API client.
 */

import axios, { AxiosError, AxiosInstance } from 'axios';
import { getAllDebridApiBaseUrl } from '@/utils/streamingEnv';
import { executeDebridRequest, isAxiosLikeError } from '@/utils/debrid/http';
import {
  DebridClientError,
  type DebridResolvedStream,
  type DebridUserInfo,
} from '@/utils/debrid/types';
import { pickBestDebridVideoFile } from '@/utils/debrid/videoPick';

const AGENT = 'featherneko';
const DEFAULT_POLL_TIMEOUT_MS = 3 * 60 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 2000;

interface AllDebridResponse<T> {
  status: 'success' | 'error';
  data?: T;
  error?: { code?: string; message?: string };
}

interface AllDebridFileEntry {
  n?: string;
  s?: number;
  l?: string;
  e?: AllDebridFileEntry[];
}

function createClient(token: string): AxiosInstance {
  return axios.create({
    baseURL: getAllDebridApiBaseUrl(),
    headers: {
      Authorization: `Bearer ${token}`,
    },
    timeout: 30000,
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseAllDebridError(error: unknown): DebridClientError {
  if (error instanceof DebridClientError) return error;
  if (!isAxiosLikeError(error)) {
    const msg = error instanceof Error && error.message ? error.message : 'AllDebrid request failed';
    return new DebridClientError(msg, { provider: 'alldebrid', retriable: true });
  }
  const axiosErr = error as AxiosError<AllDebridResponse<unknown>>;
  const status = axiosErr.response?.status;
  const apiErr = axiosErr.response?.data?.error;
  const code = apiErr?.code ?? '';
  const msg = apiErr?.message || axiosErr.message || 'AllDebrid request failed';

  const isAuthError =
    status === 401 ||
    code === 'AUTH_BAD_APIKEY' ||
    code === 'AUTH_MISSING_APIKEY' ||
    code === 'AUTH_USER_BANNED';

  const retriable =
    code === 'MAGNET_INVALID_URI' ||
    code === 'MAGNET_MUST_BE_PREMIUM' ||
    code === 'MAGNET_NO_URI' ||
    code === 'MAGNET_PROCESSING_FAILED' ||
    code === 'LINK_HOST_NOT_SUPPORTED' ||
    code === 'LINK_DOWN';

  return new DebridClientError(
    isAuthError
      ? 'Your AllDebrid API key is invalid or expired. Check Settings.'
      : msg === 'Network Error'
        ? 'Cannot reach AllDebrid (api.alldebrid.com). Check your internet connection and try again.'
        : msg,
    {
      provider: 'alldebrid',
      status,
      retriable,
      isAuthError,
    }
  );
}

function unwrap<T>(payload: AllDebridResponse<T>): T {
  if (payload.status !== 'success' || payload.data == null) {
    const code = payload.error?.code ?? '';
    const msg = payload.error?.message || 'AllDebrid request failed';
    const isAuthError = code.startsWith('AUTH_');
    const retriable =
      code.startsWith('MAGNET_') || code === 'LINK_DOWN' || code === 'LINK_HOST_NOT_SUPPORTED';
    throw new DebridClientError(msg, {
      provider: 'alldebrid',
      retriable,
      isAuthError,
    });
  }
  return payload.data;
}

/** Recursively flatten AllDebrid v4.1 file tree into `{ path, bytes, link }`. */
export function flattenAllDebridFiles(
  entries: AllDebridFileEntry[],
  prefix = ''
): { path: string; bytes: number; link: string }[] {
  const out: { path: string; bytes: number; link: string }[] = [];
  for (const entry of entries) {
    const name = entry.n ?? '';
    const fullPath = prefix ? `${prefix}/${name}` : name;
    if (Array.isArray(entry.e) && entry.e.length > 0) {
      out.push(...flattenAllDebridFiles(entry.e, fullPath));
    } else if (entry.l) {
      out.push({
        path: fullPath,
        bytes: Number(entry.s ?? 0) || 0,
        link: entry.l,
      });
    }
  }
  return out;
}

export async function validateAllDebridToken(token: string): Promise<DebridUserInfo> {
  try {
    const client = createClient(token);
    const data = await executeDebridRequest<
      AllDebridResponse<{ user: { username: string; email?: string; isPremium?: boolean } }>
    >(client, 'alldebrid', {
      method: 'GET',
      url: '/v4/user',
      params: { agent: AGENT },
    });
    const { user } = unwrap(data);
    return {
      username: user.username,
      email: user.email,
      isPremium: Boolean(user.isPremium),
    };
  } catch (err) {
    throw parseAllDebridError(err);
  }
}

export async function resolveAllDebridMagnet(
  token: string,
  magnet: string,
  options?: { timeoutMs?: number; intervalMs?: number; episodeNumber?: number }
): Promise<DebridResolvedStream> {
  const client = createClient(token);
  try {
    const uploadBody = new URLSearchParams();
    uploadBody.set('magnets[]', magnet);
    const uploadRes = await executeDebridRequest<
      AllDebridResponse<{
        magnets: {
          id: number;
          ready?: boolean;
          error?: { code?: string; message?: string };
        }[];
      }>
    >(client, 'alldebrid', {
      method: 'POST',
      url: '/v4/magnet/upload',
      data: uploadBody,
      params: { agent: AGENT },
    });

    const uploaded = unwrap(uploadRes).magnets?.[0];
    if (!uploaded) {
      throw new DebridClientError('AllDebrid returned no magnet entry', {
        provider: 'alldebrid',
        retriable: true,
      });
    }
    if (uploaded.error) {
      throw new DebridClientError(uploaded.error.message || 'AllDebrid magnet upload failed', {
        provider: 'alldebrid',
        retriable: true,
      });
    }

    const timeoutMs = options?.timeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
    const intervalMs = options?.intervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    const deadline = Date.now() + timeoutMs;

    let files: { path: string; bytes: number; link: string }[] = [];
    while (Date.now() < deadline) {
      const statusRes = await executeDebridRequest<
        AllDebridResponse<{
          magnets:
            | {
                statusCode?: number;
                status?: string;
                files?: AllDebridFileEntry[];
                links?: { link?: string; filename?: string; size?: number }[];
              }
            | {
                statusCode?: number;
                status?: string;
                files?: AllDebridFileEntry[];
                links?: { link?: string; filename?: string; size?: number }[];
              }[];
        }>
      >(client, 'alldebrid', {
        method: 'GET',
        url: '/v4.1/magnet/status',
        params: { agent: AGENT, id: uploaded.id },
      });

      const statusData = unwrap(statusRes);
      const magnetInfo = Array.isArray(statusData.magnets)
        ? statusData.magnets[0]
        : statusData.magnets;

      if (!magnetInfo) {
        throw new DebridClientError('AllDebrid magnet status missing', {
          provider: 'alldebrid',
          retriable: true,
        });
      }

      const code = magnetInfo.statusCode ?? 0;
      if (code === 4 || magnetInfo.status === 'Ready') {
        if (Array.isArray(magnetInfo.files) && magnetInfo.files.length > 0) {
          files = flattenAllDebridFiles(magnetInfo.files);
        } else if (Array.isArray(magnetInfo.links)) {
          files = magnetInfo.links
            .filter((l): l is { link: string; filename?: string; size?: number } => Boolean(l.link))
            .map((l) => ({
              path: l.filename ?? 'video.mkv',
              bytes: Number(l.size ?? 0) || 0,
              link: l.link,
            }));
        }
        break;
      }

      if (code >= 5) {
        throw new DebridClientError(
          `AllDebrid could not process torrent (${magnetInfo.status || code})`,
          { provider: 'alldebrid', retriable: true }
        );
      }

      await sleep(intervalMs);
    }

    if (!files.length) {
      throw new DebridClientError('Timed out waiting for AllDebrid torrent cache', {
        provider: 'alldebrid',
        retriable: true,
      });
    }

    const best = pickBestDebridVideoFile(files, options?.episodeNumber);
    if (!best) {
      throw new DebridClientError('This torrent has no playable video file', {
        provider: 'alldebrid',
        retriable: true,
      });
    }

    const unlockBody = new URLSearchParams();
    unlockBody.set('link', best.link);
    const unlockRes = await executeDebridRequest<
      AllDebridResponse<{ link?: string; filename?: string }>
    >(client, 'alldebrid', {
      method: 'POST',
      url: '/v4/link/unlock',
      data: unlockBody,
      params: { agent: AGENT },
    });

    const unlocked = unwrap(unlockRes);
    if (!unlocked.link) {
      throw new DebridClientError('AllDebrid returned an empty download link', {
        provider: 'alldebrid',
        retriable: true,
      });
    }

    return { url: unlocked.link, filename: unlocked.filename };
  } catch (err) {
    throw parseAllDebridError(err);
  }
}
