/** Shared HTTP error type + Retry-After handling for sync providers. */

export class SyncHttpError extends Error {
  status: number;
  retryAfterMs?: number;
  constructor(message: string, status: number, retryAfterMs?: number) {
    super(message);
    this.name = 'SyncHttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
  get isAuth() {
    return this.status === 401;
  }
  get isRateLimit() {
    return this.status === 429;
  }
  /** 0 = network failure. */
  get isTransient() {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

export function retryAfterMs(res: Response): number | undefined {
  const v = res.headers.get('Retry-After');
  if (!v) return undefined;
  const s = Number(v);
  return Number.isFinite(s) ? s * 1000 : undefined;
}

export async function syncFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    throw new SyncHttpError(e instanceof Error ? e.message : 'Network error', 0);
  }
}
