/**
 * Fetch torrent indexer URLs. On web, routes through stream-proxy /torrent-fetch (CORS).
 */

import axios from 'axios';
import { Platform } from 'react-native';
import { ensureLocalServerStarted, isLocalServerAvailable } from '@/utils/localServer';
import { getStreamProxyOrigin, getTorrentFetchProxyUrl } from '@/utils/streamingEnv';

/** Avoid wrapping /nyaa or other stream-proxy routes in /torrent-fetch (breaks on web). */
function isAlreadyStreamProxied(url: string): boolean {
  const origin = getStreamProxyOrigin();
  if (!origin) return false;
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

export async function torrentFetchText(url: string, accept = '*/*'): Promise<string> {
  if (Platform.OS === 'android') {
    await ensureLocalServerStarted();
  }
  const proxy = getTorrentFetchProxyUrl();
  const useProxy =
    (Platform.OS === 'web' || isLocalServerAvailable()) &&
    Boolean(proxy) &&
    !isAlreadyStreamProxied(url);

  const target = useProxy
    ? `${proxy}?url=${encodeURIComponent(url)}`
    : url;

  const headers: Record<string, string> = { Accept: accept };
  if (Platform.OS !== 'web') {
    headers['User-Agent'] = 'Mozilla/5.0 (compatible; Featherneko/1.0)';
  }

  const { data } = await axios.get<string>(target, {
    timeout: 25000,
    headers,
    responseType: 'text',
    transformResponse: [(payload) => payload],
  });

  return typeof data === 'string' ? data : String(data ?? '');
}

export async function torrentFetchJson<T>(url: string): Promise<T> {
  const text = await torrentFetchText(url, 'application/json,text/plain,*/*');
  return JSON.parse(text) as T;
}

/** Try candidate mirror URLs in order until one returns non-empty text. */
export async function torrentFetchFirstOk(urls: string[], accept = '*/*'): Promise<string> {
  let lastErr: unknown;
  for (const url of urls) {
    try {
      return await torrentFetchText(url, accept);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error('All torrent mirror URLs failed');
}
