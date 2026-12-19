/**
 * Circuit breaker via the central wrapper (mocked axios, fake timers).
 */

import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchWithSourceHealth, fetchWithStaleFallback } from '../fetchWithSourceHealth';
import {
  getCircuitState,
  getSourceHealth,
  getSourceSnapshot,
  hydrateSourceHealth,
  isSourceAvailable,
  markFailure,
  resetSourceHealth,
} from '../source/sourceHealth';
import { resetSourceBudgets } from '../source/sourceBudget';
import { CIRCUIT_CONFIG } from '../source/sourceConfig';
import { recordCacheMetric } from '../metrics';

jest.mock('axios', () => ({ __esModule: true, default: { request: jest.fn(), create: jest.fn() } }));
jest.mock('../metrics', () => ({ recordCacheMetric: jest.fn() }));

const request = axios.request as jest.Mock;
const metric = recordCacheMetric as jest.Mock;
const timeoutErr = () => Object.assign(new Error('timeout of 8000ms exceeded'), { code: 'ECONNABORTED' });
const ok = (data: unknown = {}) => ({ status: 200, data, headers: {} });
const MIN = 60 * 1000;

async function failTimes(n: number, source: 'jikan' | 'kitsu' = 'jikan') {
  for (let i = 0; i < n; i++) {
    request.mockRejectedValueOnce(timeoutErr());
    await expect(fetchWithSourceHealth('https://x/y', { source })).rejects.toBeTruthy();
  }
}

beforeEach(async () => {
  jest.useFakeTimers({ now: 1_700_000_000_000 });
  request.mockReset();
  metric.mockReset();
  resetSourceHealth();
  resetSourceBudgets();
  await AsyncStorage.clear();
});

afterEach(() => {
  resetSourceBudgets();
  jest.useRealTimers();
});

describe('circuit breaker', () => {
  it('opens after 2 timeouts and short-circuits without calling the network', async () => {
    await failTimes(2);
    expect(getCircuitState('jikan')).toBe('open');
    expect(getSourceHealth('jikan')).toBe('open');
    expect(isSourceAvailable('jikan')).toBe(false);
    expect(metric).toHaveBeenCalledWith('circuit_opened', expect.objectContaining({ source: 'jikan' }));
    expect(metric).toHaveBeenCalledWith('source_timeout', expect.objectContaining({ source: 'jikan' }));

    request.mockResolvedValue(ok());
    await expect(fetchWithSourceHealth('https://x/y', { source: 'jikan' })).rejects.toMatchObject({
      code: 'ESOURCEOPEN',
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(metric).toHaveBeenCalledWith('circuit_short_circuited', expect.objectContaining({ source: 'jikan' }));
    // other sources are unaffected
    expect(isSourceAvailable('kitsu')).toBe(true);
  });

  it('counts connection errors and 5xx but not 4xx or cancellations', async () => {
    request.mockRejectedValueOnce(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
    await expect(fetchWithSourceHealth('u', { source: 'kitsu' })).rejects.toBeTruthy();
    request.mockRejectedValueOnce(Object.assign(new Error('404'), { response: { status: 404, headers: {} } }));
    await expect(fetchWithSourceHealth('u', { source: 'kitsu' })).rejects.toBeTruthy();
    request.mockRejectedValueOnce(Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' }));
    await expect(fetchWithSourceHealth('u', { source: 'kitsu' })).rejects.toBeTruthy();
    expect(getCircuitState('kitsu')).toBe('closed');
    request.mockRejectedValueOnce(Object.assign(new Error('503'), { response: { status: 503, headers: {} } }));
    await expect(fetchWithSourceHealth('u', { source: 'kitsu' })).rejects.toBeTruthy();
    expect(getCircuitState('kitsu')).toBe('open');
  });

  it('doubles backoff on each failed half-open probe, capped', async () => {
    await failTimes(2);
    expect(getSourceSnapshot('jikan').backoffMs).toBe(1 * MIN);

    const expected = [2, 4, 8, 16, 30, 30];
    for (const mins of expected) {
      jest.advanceTimersByTime(getSourceSnapshot('jikan').backoffMs);
      expect(getCircuitState('jikan')).toBe('half_open');
      await failTimes(1); // the probe fails
      expect(getCircuitState('jikan')).toBe('open');
      expect(getSourceSnapshot('jikan').backoffMs).toBe(mins * MIN);
    }
    expect(CIRCUIT_CONFIG.maxBackoffMs).toBe(30 * MIN);
  });

  it('half-open allows a single probe; success closes and resets backoff', async () => {
    await failTimes(2);
    jest.advanceTimersByTime(1 * MIN);
    expect(isSourceAvailable('jikan')).toBe(true);

    let resolveProbe!: (v: unknown) => void;
    request.mockImplementationOnce(() => new Promise((r) => (resolveProbe = r)));
    const probe = fetchWithSourceHealth('u', { source: 'jikan' });
    await jest.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(3);

    // concurrent request while probe is in flight short-circuits
    await expect(fetchWithSourceHealth('u', { source: 'jikan' })).rejects.toMatchObject({ code: 'ESOURCEOPEN' });

    resolveProbe(ok({ a: 1 }));
    await expect(probe).resolves.toMatchObject({ data: { a: 1 } });
    expect(getCircuitState('jikan')).toBe('closed');
    expect(getSourceHealth('jikan')).toBe('healthy');
    expect(getSourceSnapshot('jikan').backoffMs).toBe(0);

    // next open starts again from the base backoff
    await failTimes(2);
    expect(getSourceSnapshot('jikan').backoffMs).toBe(1 * MIN);
  });

  it('persists the open state and restores it after restart', async () => {
    await failTimes(2);
    await jest.advanceTimersByTimeAsync(0);
    const raw = await AsyncStorage.getItem(CIRCUIT_CONFIG.persistKey);
    expect(JSON.parse(raw!).jikan.openUntil).toBeGreaterThan(Date.now());

    resetSourceHealth(); // simulate restart
    expect(isSourceAvailable('jikan')).toBe(true);
    await hydrateSourceHealth();
    expect(isSourceAvailable('jikan')).toBe(false);
  });

  it('ignores expired persisted entries and tolerates storage failure', async () => {
    await AsyncStorage.setItem(
      CIRCUIT_CONFIG.persistKey,
      JSON.stringify({ jikan: { openUntil: Date.now() - 1, backoffMs: MIN } })
    );
    await hydrateSourceHealth();
    expect(isSourceAvailable('jikan')).toBe(true);

    resetSourceHealth();
    const spy = jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('boom'));
    await expect(hydrateSourceHealth()).resolves.toBeUndefined();
    spy.mockRestore();
  });

  it('never opens the circuit for the multi-host provider source', async () => {
    for (let i = 0; i < 3; i++) {
      request.mockRejectedValueOnce(timeoutErr());
      await expect(fetchWithSourceHealth('https://p/x', { source: 'provider' })).rejects.toBeTruthy();
    }
    expect(getCircuitState('provider')).toBe('closed');
    expect(isSourceAvailable('provider')).toBe(true);
  });

  it('plain markFailure without an error only degrades (legacy semantics)', () => {
    for (let i = 0; i < 3; i++) markFailure('anilist');
    expect(getSourceHealth('anilist')).toBe('degraded');
    expect(getCircuitState('anilist')).toBe('closed');
  });

  it('fetchWithStaleFallback returns cached without fetching while open', async () => {
    await failTimes(2);
    const fetcher = jest.fn();
    await expect(
      fetchWithStaleFallback(async () => 'cached', fetcher, { source: 'jikan' })
    ).resolves.toBe('cached');
    expect(fetcher).not.toHaveBeenCalled();
  });
});
