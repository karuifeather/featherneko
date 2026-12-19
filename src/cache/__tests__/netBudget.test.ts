/**
 * Per-source budget: spacing, priority, header adaptation, AIMD on 429, default timeout.
 */

import axios from 'axios';
import { fetchWithSourceHealth, postJsonWithSourceHealth } from '../fetchWithSourceHealth';
import {
  getBudgetSnapshot,
  resetSourceBudgets,
  scheduleSourceRequest,
  shouldDeferBackground,
  applyRateLimitHeaders,
} from '../source/sourceBudget';
import { getSourceHealth, resetSourceHealth } from '../source/sourceHealth';
import { AIMD_CONFIG, DEFAULT_TIMEOUT_MS } from '../source/sourceConfig';
import { parseRetryAfterMs, parseRateLimitResetAt } from '../net/netErrors';
import { recordCacheMetric } from '../metrics';

jest.mock('axios', () => ({ __esModule: true, default: { request: jest.fn(), create: jest.fn() } }));
jest.mock('../metrics', () => ({ recordCacheMetric: jest.fn() }));

const request = axios.request as jest.Mock;
const metric = recordCacheMetric as jest.Mock;
const ok = (headers: Record<string, string> = {}) => ({ status: 200, data: {}, headers });
const T0 = 1_700_000_000_000;

beforeEach(() => {
  jest.useFakeTimers({ now: T0 });
  request.mockReset();
  metric.mockReset();
  resetSourceHealth();
  resetSourceBudgets();
});

afterEach(() => {
  resetSourceBudgets();
  jest.useRealTimers();
});

describe('default timeout', () => {
  it('applies the per-source default and lets the caller override', async () => {
    request.mockResolvedValue(ok());
    await fetchWithSourceHealth('u', { source: 'kitsu' });
    expect(request.mock.calls[0][0].timeout).toBe(DEFAULT_TIMEOUT_MS);
    await fetchWithSourceHealth('u', { source: 'provider', timeout: 15000 });
    expect(request.mock.calls[1][0].timeout).toBe(15000);
    await fetchWithSourceHealth('u');
    expect(request.mock.calls[2][0].timeout).toBe(DEFAULT_TIMEOUT_MS);
  });

  it('postJson keeps Content-Type when caller passes headers', async () => {
    request.mockResolvedValue(ok());
    await postJsonWithSourceHealth('u', { q: 1 }, { source: 'anilist', headers: { Authorization: 'x' } });
    const cfg = request.mock.calls[0][0];
    expect(cfg.method).toBe('POST');
    expect(cfg.data).toEqual({ q: 1 });
    expect(cfg.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'x' });
    expect(cfg.timeout).toBe(DEFAULT_TIMEOUT_MS);
    expect(cfg.source).toBeUndefined();
  });
});

describe('budget spacing', () => {
  it('spaces Jikan requests to 3 per second', async () => {
    const starts: number[] = [];
    const ps = Array.from({ length: 7 }, () =>
      scheduleSourceRequest('jikan', async () => {
        starts.push(Date.now() - T0);
      })
    );
    await jest.advanceTimersByTimeAsync(5000);
    await Promise.all(ps);
    expect(starts).toHaveLength(7);
    // no more than 3 starts in any rolling second
    for (let i = 3; i < starts.length; i++) expect(starts[i] - starts[i - 3]).toBeGreaterThanOrEqual(1000);
  });

  it('caps per-minute and resumes after the window', async () => {
    applyRateLimitHeaders('aniskip', { 'x-ratelimit-limit': '2' });
    const starts: number[] = [];
    const ps = Array.from({ length: 3 }, () =>
      scheduleSourceRequest('aniskip', async () => {
        starts.push(Date.now() - T0);
      })
    );
    await jest.advanceTimersByTimeAsync(1000);
    expect(starts).toEqual([0, 0]);
    await jest.advanceTimersByTimeAsync(60_000);
    await Promise.all(ps);
    expect(starts[2]).toBeGreaterThanOrEqual(60_000);
  });

  it('runs queued foreground requests before queued background ones', async () => {
    applyRateLimitHeaders('mal', { 'x-ratelimit-limit': '1' });
    const order: string[] = [];
    const first = scheduleSourceRequest('mal', async () => order.push('first'));
    const bg = scheduleSourceRequest('mal', async () => order.push('bg'), 'background');
    const fg = scheduleSourceRequest('mal', async () => order.push('fg'), 'foreground');
    await jest.advanceTimersByTimeAsync(130_000);
    await Promise.all([first, bg, fg]);
    expect(order).toEqual(['first', 'fg', 'bg']);
  });
});

describe('header adaptation', () => {
  it('adopts x-ratelimit-limit/remaining/reset and defers background when low', async () => {
    expect(getBudgetSnapshot('anilist').perMinute).toBe(30);
    request.mockResolvedValueOnce(
      ok({ 'x-ratelimit-limit': '90', 'x-ratelimit-remaining': '3', 'x-ratelimit-reset': '60' })
    );
    await fetchWithSourceHealth('u', { source: 'anilist' });
    const snap = getBudgetSnapshot('anilist');
    expect(snap.perMinute).toBe(90);
    expect(snap.headerRemaining).toBe(3);
    expect(snap.remaining).toBe(3);
    expect(shouldDeferBackground('anilist')).toBe(true);

    request.mockResolvedValue(ok());
    await expect(
      fetchWithSourceHealth('u', { source: 'anilist', priority: 'background' })
    ).rejects.toMatchObject({ code: 'ESOURCEDEFERRED' });
    expect(metric).toHaveBeenCalledWith('budget_deferred', expect.objectContaining({ source: 'anilist' }));
    // foreground still goes through
    await expect(fetchWithSourceHealth('u', { source: 'anilist' })).resolves.toBeTruthy();

    // after reset, header remaining is forgotten
    jest.advanceTimersByTime(61_000);
    expect(shouldDeferBackground('anilist')).toBe(false);
  });

  it('waits for reset when header remaining hits 0', async () => {
    applyRateLimitHeaders('kitsu', { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String((T0 + 10_000) / 1000) });
    let ran = false;
    const p = scheduleSourceRequest('kitsu', async () => {
      ran = true;
    });
    await jest.advanceTimersByTimeAsync(9_000);
    expect(ran).toBe(false);
    await jest.advanceTimersByTimeAsync(1_500);
    await p;
    expect(ran).toBe(true);
  });

  it('parses Retry-After seconds and HTTP-date, and reset as epoch or delta', () => {
    expect(parseRetryAfterMs('30', T0)).toBe(30_000);
    expect(parseRetryAfterMs(new Date(T0 + 5000).toUTCString(), T0)).toBe(5000);
    expect(parseRetryAfterMs('garbage', T0)).toBeUndefined();
    expect(parseRateLimitResetAt('60', T0)).toBe(T0 + 60_000);
    expect(parseRateLimitResetAt(String(T0 / 1000 + 5), T0)).toBe(T0 + 5000);
  });
});

describe('429 handling', () => {
  const tooMany = (retryAfter?: string) =>
    Object.assign(new Error('429'), {
      response: { status: 429, headers: retryAfter ? { 'retry-after': retryAfter } : {} },
    });

  it('halves concurrency on 429, honours Retry-After, and recovers additively', async () => {
    expect(getBudgetSnapshot('kitsu').concurrency).toBe(4);
    request.mockRejectedValueOnce(tooMany('2'));
    await expect(fetchWithSourceHealth('u', { source: 'kitsu' })).rejects.toBeTruthy();
    expect(getBudgetSnapshot('kitsu').concurrency).toBe(2);
    expect(getSourceHealth('kitsu')).toBe('rate_limited');
    expect(getBudgetSnapshot('kitsu').pausedUntil).toBe(T0 + 2000);

    request.mockRejectedValueOnce(tooMany('1'));
    const p = fetchWithSourceHealth('u', { source: 'kitsu' });
    p.catch(() => {});
    await jest.advanceTimersByTimeAsync(2000); // wait out the pause
    await expect(p).rejects.toBeTruthy();
    expect(getBudgetSnapshot('kitsu').concurrency).toBe(1);

    await jest.advanceTimersByTimeAsync(1000);
    request.mockResolvedValue(ok());
    for (let i = 0; i < AIMD_CONFIG.successesPerIncrease; i++) {
      await fetchWithSourceHealth('u', { source: 'kitsu' });
    }
    expect(getBudgetSnapshot('kitsu').concurrency).toBe(2);
  });

  it('limits in-flight requests to the current concurrency', async () => {
    request.mockRejectedValueOnce(tooMany('0'));
    await expect(fetchWithSourceHealth('u', { source: 'mal' })).rejects.toBeTruthy(); // 3 -> 1
    expect(getBudgetSnapshot('mal').concurrency).toBe(1);
    let inFlight = 0;
    let peak = 0;
    const ps = Array.from({ length: 3 }, () =>
      scheduleSourceRequest('mal', async () => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 100));
        inFlight--;
      })
    );
    await jest.advanceTimersByTimeAsync(1000);
    await Promise.all(ps);
    expect(peak).toBe(1);
  });
});
