/**
 * Premiumize.me REST API client.
 */

import axios, { AxiosError, AxiosInstance } from 'axios';
import { getPremiumizeApiBaseUrl } from '@/utils/streamingEnv';
import { executeDebridRequest, isAxiosLikeError } from '@/utils/debrid/http';
import {
  DebridClientError,
  type DebridResolvedStream,
  type DebridUserInfo,
} from '@/utils/debrid/types';
import { pickBestDebridVideoFile } from '@/utils/debrid/videoPick';

const DEFAULT_POLL_TIMEOUT_MS = 3 * 60 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 2000;

interface PmContentItem {
  id?: string;
  name?: string;
  path?: string;
  size?: number;
  link?: string;
  stream_link?: string;
  type?: string;
}

interface PmTransferItem {
  id: string;
  name?: string;
  status?: string;
  message?: string;
  folder_id?: string;
  file_id?: string;
}

function createClient(token: string): AxiosInstance {
  return axios.create({
    baseURL: getPremiumizeApiBaseUrl(),
    headers: {
      Authorization: `Bearer ${token}`,
    },
    timeout: 30000,
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parsePremiumizeError(error: unknown): DebridClientError {
  if (error instanceof DebridClientError) return error;
  if (!isAxiosLikeError(error)) {
    const msg =
      error instanceof Error && error.message ? error.message : 'Premiumize request failed';
    return new DebridClientError(msg, { provider: 'premiumize', retriable: true });
  }
  const axiosErr = error as AxiosError<{ message?: string }>;
  const status = axiosErr.response?.status;
  const msg = axiosErr.response?.data?.message || axiosErr.message || 'Premiumize request failed';
  const isAuthError = status === 401 || status === 403 || /invalid.*api|not logged/i.test(msg);

  return new DebridClientError(
    isAuthError
      ? 'Your Premiumize API key is invalid or unauthorized. Check Settings.'
      : msg === 'Network Error'
        ? 'Cannot reach Premiumize (www.premiumize.me). Check your internet connection and try again.'
        : msg,
    {
      provider: 'premiumize',
      status,
      retriable: !isAuthError,
      isAuthError,
    }
  );
}

export async function validatePremiumizeToken(token: string): Promise<DebridUserInfo> {
  try {
    const client = createClient(token);
    const data = await executeDebridRequest<{
      status?: string;
      message?: string;
      customer_id?: string | number;
      premium_until?: number | false;
    }>(client, 'premiumize', {
      method: 'GET',
      url: '/account/info',
    });

    if (data.status !== 'success') {
      throw new DebridClientError(data.message || 'Invalid Premiumize API key', {
        provider: 'premiumize',
        isAuthError: true,
      });
    }

    const premiumUntil = typeof data.premium_until === 'number' ? data.premium_until : 0;
    return {
      username: data.customer_id ? `Customer ${data.customer_id}` : 'Premiumize User',
      isPremium: premiumUntil * 1000 > Date.now(),
    };
  } catch (err) {
    throw parsePremiumizeError(err);
  }
}

export async function resolvePremiumizeMagnet(
  token: string,
  magnet: string,
  options?: { timeoutMs?: number; intervalMs?: number; episodeNumber?: number }
): Promise<DebridResolvedStream> {
  const client = createClient(token);
  try {
    const body = new URLSearchParams();
    body.set('src', magnet);

    // Fast path: cached torrents return direct download links immediately via /transfer/directdl.
    try {
      const directRes = await executeDebridRequest<{
        status?: string;
        content?: PmContentItem[];
      }>(client, 'premiumize', {
        method: 'POST',
        url: '/transfer/directdl',
        data: body,
      });

      if (directRes.status === 'success' && Array.isArray(directRes.content) && directRes.content.length > 0) {
        const candidates = directRes.content
          .filter((item) => Boolean(item.link || item.stream_link))
          .map((item) => ({
            path: item.path || item.name || '',
            bytes: Number(item.size ?? 0) || 0,
            url: item.link || item.stream_link || '',
          }));
        const best = pickBestDebridVideoFile(candidates, options?.episodeNumber);
        if (best) {
          return { url: best.url, filename: best.path };
        }
      }
    } catch {
      // Fall through to transfer/create if uncached
    }

    const createBody = new URLSearchParams();
    createBody.set('src', magnet);
    const createRes = await executeDebridRequest<{
      status?: string;
      id?: string;
      message?: string;
    }>(client, 'premiumize', {
      method: 'POST',
      url: '/transfer/create',
      data: createBody,
    });

    if (createRes.status !== 'success' || !createRes.id) {
      throw new DebridClientError(createRes.message || 'Premiumize transfer creation failed', {
        provider: 'premiumize',
        retriable: true,
      });
    }

    const transferId = createRes.id;
    const timeoutMs = options?.timeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
    const intervalMs = options?.intervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    const deadline = Date.now() + timeoutMs;

    let finished: PmTransferItem | null = null;
    while (Date.now() < deadline) {
      const listRes = await executeDebridRequest<{
        status?: string;
        transfers?: PmTransferItem[];
      }>(client, 'premiumize', {
        method: 'GET',
        url: '/transfer/list',
      });
      const item = (listRes.transfers ?? []).find((t) => t.id === transferId);

      if (item?.status === 'finished') {
        finished = item;
        break;
      }
      if (item?.status === 'error' || item?.status === 'deleted') {
        throw new DebridClientError(item.message || 'Premiumize transfer failed', {
          provider: 'premiumize',
          retriable: true,
        });
      }

      await sleep(intervalMs);
    }

    if (!finished) {
      throw new DebridClientError('Timed out waiting for Premiumize transfer', {
        provider: 'premiumize',
        retriable: true,
      });
    }

    if (finished.file_id) {
      const itemRes = await executeDebridRequest<{
        name?: string;
        link?: string;
        stream_link?: string;
      }>(client, 'premiumize', {
        method: 'GET',
        url: '/item/details',
        params: { id: finished.file_id },
      });
      const url = itemRes.link || itemRes.stream_link;
      if (url) return { url, filename: itemRes.name };
    }

    if (finished.folder_id) {
      const folderRes = await executeDebridRequest<{ content?: PmContentItem[] }>(
        client,
        'premiumize',
        {
          method: 'GET',
          url: '/folder/list',
          params: { id: finished.folder_id },
        }
      );
      const candidates = (folderRes.content ?? [])
        .filter((item) => Boolean(item.link || item.stream_link))
        .map((item) => ({
          path: item.name || item.path || '',
          bytes: Number(item.size ?? 0) || 0,
          url: item.link || item.stream_link || '',
        }));
      const best = pickBestDebridVideoFile(candidates, options?.episodeNumber);
      if (best) return { url: best.url, filename: best.path };
    }

    throw new DebridClientError('This torrent has no playable video file', {
      provider: 'premiumize',
      retriable: true,
    });
  } catch (err) {
    throw parsePremiumizeError(err);
  }
}
