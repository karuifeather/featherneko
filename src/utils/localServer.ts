import { NativeModules, Platform } from 'react-native';

export interface LocalServerRequestLog {
  timestampMs: number;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  note?: string | null;
}

export interface LocalServerInfo {
  running: boolean;
  port: number;
  origin: string;
  startedAtMs?: number;
  uptimeMs?: number;
  requestCount?: number;
  activeRequests?: number;
  torrentReady?: boolean;
  torrentSessionRunning?: boolean;
  activeTorrents?: number;
  lastRequestAtMs?: number;
  lastRequestMethod?: string | null;
  lastRequestPath?: string | null;
  lastRequestStatus?: number;
  lastError?: string | null;
  recentRequests?: LocalServerRequestLog[];
}

export interface LocalServerHealthPayload {
  ok?: boolean;
  port?: number;
  origin?: string;
  startedAtMs?: number;
  uptimeMs?: number;
  requestCount?: number;
  activeRequests?: number;
  torrentReady?: boolean;
  torrentSessionRunning?: boolean;
  activeTorrents?: number;
  lastRequestAtMs?: number;
  lastRequestMethod?: string | null;
  lastRequestPath?: string | null;
  lastRequestStatus?: number;
  lastError?: string | null;
  recentRequests?: LocalServerRequestLog[];
}

export interface LocalServerHealthResult {
  ok: boolean;
  origin: string | null;
  port: number | null;
  latencyMs: number;
  statusCode?: number;
  payload?: LocalServerHealthPayload | null;
  error?: string | null;
}

export interface LocalServerDiagnostics {
  platform: string;
  available: boolean;
  modulePresent: boolean;
  startMethodPresent: boolean;
  cachedOrigin: string | null;
  cachedPort: number | null;
  lastError: string | null;
}

export interface LocalTorrentFile {
  index: number;
  path: string;
  name: string;
  bytes: number;
}

export interface LocalTorrentMetadata {
  infoHash: string;
  name: string;
  files: LocalTorrentFile[];
}

export interface LocalTorrentStreamInfo {
  infoHash: string;
  name: string;
  fileIndex: number;
  filePath: string;
  fileName: string;
  fileSize: number;
  streamUrl: string;
}

export interface LocalTorrentStatus {
  infoHash: string;
  name: string;
  state: string;
  progress: number;
  fileProgress: number;
  downloadRate: number;
  uploadRate: number;
  numPeers: number;
  numSeeds: number;
  downloadedBytes: number;
  totalBytes: number;
}

interface LocalServerNativeModule {
  startServer(): Promise<LocalServerInfo>;
  getServerInfo(): Promise<LocalServerInfo | null>;
  prepareTorrent(magnetOrHash: string): Promise<LocalTorrentMetadata>;
  startTorrentStream(magnetOrHash: string, fileIndex: number): Promise<LocalTorrentStreamInfo>;
  getTorrentStatus(infoHash: string): Promise<LocalTorrentStatus | null>;
  pauseTorrent(infoHash: string): Promise<boolean>;
  stopTorrent(infoHash: string, deleteFiles: boolean): Promise<boolean>;
  clearTorrentCache(): Promise<boolean>;
}

function getNativeModule(): LocalServerNativeModule | null {
  if (Platform.OS !== 'android') return null;
  const mod = NativeModules?.LocalServer as LocalServerNativeModule | undefined;
  if (!mod || typeof mod.startServer !== 'function') return null;
  return mod;
}

let cachedOrigin: string | null = null;
let cachedPort: number | null = null;
let startPromise: Promise<{ port: number; origin: string } | null> | null = null;
let lastStartError: string | null = null;

function formatNativeError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return String(err ?? 'Unknown error');
}

export function isLocalServerAvailable(): boolean {
  return getNativeModule() !== null;
}

export function getLocalServerOrigin(): string | null {
  return cachedOrigin;
}

export function getLocalServerPort(): number | null {
  return cachedPort;
}

export function getLocalServerLastError(): string | null {
  return lastStartError;
}

export function getLocalServerDiagnostics(): LocalServerDiagnostics {
  const mod = NativeModules?.LocalServer as Record<string, unknown> | undefined;
  return {
    platform: Platform.OS,
    available: getNativeModule() !== null,
    modulePresent: Boolean(mod),
    startMethodPresent: typeof mod?.startServer === 'function',
    cachedOrigin,
    cachedPort,
    lastError: lastStartError,
  };
}

export function resetLocalServerCacheForTest(): void {
  cachedOrigin = null;
  cachedPort = null;
  startPromise = null;
  lastStartError = null;
}

export async function ensureLocalServerStarted(
  force = false
): Promise<{ port: number; origin: string } | null> {
  const mod = getNativeModule();
  if (!mod) return null;
  if (force) {
    cachedOrigin = null;
    cachedPort = null;
    startPromise = null;
  }
  if (cachedOrigin && cachedPort) {
    return { port: cachedPort, origin: cachedOrigin };
  }
  if (!startPromise) {
    startPromise = mod
      .startServer()
      .then((res) => {
        if (res?.origin && res?.port) {
          cachedOrigin = res.origin;
          cachedPort = res.port;
          lastStartError = null;
          return { port: res.port, origin: res.origin };
        }
        lastStartError = 'Native startServer() returned empty port/origin';
        return null;
      })
      .catch((err) => {
        lastStartError = formatNativeError(err);
        return null;
      })
      .finally(() => {
        startPromise = null;
      });
  }
  return startPromise;
}

export async function getLocalServerInfo(): Promise<LocalServerInfo | null> {
  const mod = getNativeModule();
  if (!mod) return null;
  try {
    const info = await mod.getServerInfo();
    if (info?.running && info.origin && info.port) {
      cachedOrigin = info.origin;
      cachedPort = info.port;
    }
    return info;
  } catch (err) {
    lastStartError = formatNativeError(err);
    return null;
  }
}

export async function pingLocalServerHealth(timeoutMs = 5000): Promise<LocalServerHealthResult> {
  const startMs = Date.now();
  const diag = getLocalServerDiagnostics();
  if (!diag.available) {
    const reason =
      Platform.OS !== 'android'
        ? `In-phone local server only runs on Android (current platform: ${Platform.OS}).`
        : diag.modulePresent
          ? 'LocalServer native module was found without startServer(); rebuild and reinstall the Android APK.'
          : 'LocalServer native module is unavailable. Make sure you are running the rebuilt Android APK (not Expo Go).';
    return {
      ok: false,
      origin: null,
      port: null,
      latencyMs: Date.now() - startMs,
      error: reason,
    };
  }

  const started = await ensureLocalServerStarted();
  const origin = started?.origin ?? cachedOrigin;
  const port = started?.port ?? cachedPort;
  if (!origin || !port) {
    return {
      ok: false,
      origin: null,
      port: null,
      latencyMs: Date.now() - startMs,
      error: lastStartError ?? 'Local HTTP server did not start.',
    };
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(`${origin}/health`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      ...(controller ? { signal: controller.signal } : {}),
    });
    const latencyMs = Date.now() - startMs;
    const text = await res.text();
    let payload: LocalServerHealthPayload | null = null;
    try {
      payload = text ? (JSON.parse(text) as LocalServerHealthPayload) : null;
    } catch {
      payload = null;
    }
    if (!res.ok || payload?.ok === false) {
      return {
        ok: false,
        origin,
        port,
        latencyMs,
        statusCode: res.status,
        payload,
        error: `Local health check returned HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      origin: payload?.origin || origin,
      port: payload?.port || port,
      latencyMs,
      statusCode: res.status,
      payload,
      error: null,
    };
  } catch (err) {
    const msg = formatNativeError(err);
    lastStartError = msg;
    return {
      ok: false,
      origin,
      port,
      latencyMs: Date.now() - startMs,
      error: `Failed to reach ${origin}/health: ${msg}`,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function prepareLocalTorrent(magnetOrHash: string): Promise<LocalTorrentMetadata> {
  const mod = getNativeModule();
  if (!mod) {
    throw new Error('In-phone torrent server is only available in the native Android app.');
  }
  await ensureLocalServerStarted();
  return mod.prepareTorrent(magnetOrHash);
}

export async function startLocalTorrentStream(
  magnetOrHash: string,
  fileIndex: number
): Promise<LocalTorrentStreamInfo> {
  const mod = getNativeModule();
  if (!mod) {
    throw new Error('In-phone torrent server is only available in the native Android app.');
  }
  await ensureLocalServerStarted();
  return mod.startTorrentStream(magnetOrHash, fileIndex);
}

export async function getLocalTorrentStatus(infoHash: string): Promise<LocalTorrentStatus | null> {
  const mod = getNativeModule();
  if (!mod) return null;
  try {
    return await mod.getTorrentStatus(infoHash);
  } catch {
    return null;
  }
}

export async function pauseLocalTorrent(infoHash: string): Promise<void> {
  const mod = getNativeModule();
  if (!mod || !infoHash) return;
  await mod.pauseTorrent(infoHash).catch(() => {});
}

export async function stopLocalTorrent(infoHash: string, deleteFiles = true): Promise<void> {
  const mod = getNativeModule();
  if (!mod || !infoHash) return;
  await mod.stopTorrent(infoHash, deleteFiles).catch(() => {});
}

export async function clearLocalTorrentCache(): Promise<void> {
  const mod = getNativeModule();
  if (!mod) return;
  await mod.clearTorrentCache().catch(() => {});
}
