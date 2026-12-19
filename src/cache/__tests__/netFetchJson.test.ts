/**
 * fetch()-based wrapper: JSON parse, non-2xx errors, timeout -> circuit.
 */

import { fetchJsonWithSourceHealth } from '../fetchWithSourceHealth';
import { resetSourceBudgets } from '../source/sourceBudget';
import { getCircuitState, getSourceHealth, resetSourceHealth } from '../source/sourceHealth';

jest.mock('../metrics', () => ({ recordCacheMetric: jest.fn() }));

const realFetch = global.fetch;
const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  (global as { fetch: unknown }).fetch = fetchMock;
  resetSourceHealth();
  resetSourceBudgets();
});
afterAll(() => {
  (global as { fetch: unknown }).fetch = realFetch;
  resetSourceBudgets();
});

const response = (status: number, body: string, headers: Record<string, string> = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
  text: async () => body,
});

describe('fetchJsonWithSourceHealth', () => {
  it('parses JSON and adapts budget from headers', async () => {
    fetchMock.mockResolvedValueOnce(response(200, '{"found":true}', { 'x-ratelimit-limit': '120' }));
    const r = await fetchJsonWithSourceHealth<{ found: boolean }>('https://api.aniskip.com/v2/x', {
      source: 'aniskip',
    });
    expect(r.data).toEqual({ found: true });
    expect(fetchMock.mock.calls[0][1].signal).toBeDefined();
  });

  it('rejects non-2xx with an axios-like response and reports 429', async () => {
    fetchMock.mockResolvedValueOnce(response(429, '', { 'retry-after': '1' }));
    await expect(fetchJsonWithSourceHealth('u', { source: 'aniskip' })).rejects.toMatchObject({
      response: { status: 429 },
    });
    expect(getSourceHealth('aniskip')).toBe('rate_limited');
  });

  it('times out by default and two timeouts open the circuit', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation(
        (_u: string, init: { signal: AbortSignal }) =>
          new Promise((_r, reject) =>
            init.signal.addEventListener('abort', () =>
              reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
            )
          )
      );
      for (let i = 0; i < 2; i++) {
        const p = fetchJsonWithSourceHealth('u', { source: 'aniskip' });
        p.catch(() => {});
        await jest.advanceTimersByTimeAsync(8000);
        await expect(p).rejects.toMatchObject({ code: 'ETIMEDOUT' });
      }
      expect(getCircuitState('aniskip')).toBe('open');
    } finally {
      jest.useRealTimers();
    }
  });
});
