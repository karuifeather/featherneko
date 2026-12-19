/**
 * Conditional requests: validators, 304 -> notModified, Expires hint.
 */

import axios from 'axios';
import { fetchConditional, isFetcherResult, isFetchedResult, isNotModifiedResult } from '../net/conditional';
import { resetSourceBudgets } from '../source/sourceBudget';
import { getSourceHealth, markFailure, resetSourceHealth } from '../source/sourceHealth';
import { recordCacheMetric } from '../metrics';

jest.mock('axios', () => ({ __esModule: true, default: { request: jest.fn(), create: jest.fn() } }));
jest.mock('../metrics', () => ({ recordCacheMetric: jest.fn() }));

const request = axios.request as jest.Mock;
const metric = recordCacheMetric as jest.Mock;

beforeEach(() => {
  request.mockReset();
  metric.mockReset();
  resetSourceHealth();
  resetSourceBudgets();
});
afterAll(() => resetSourceBudgets());

describe('fetchConditional', () => {
  it('captures ETag / Last-Modified from a 200 and sends no conditional headers without prev', async () => {
    request.mockResolvedValueOnce({
      status: 200,
      data: { x: 1 },
      headers: { etag: 'W/"abc"', 'last-modified': 'Wed, 01 Jan 2025 00:00:00 GMT' },
    });
    const r = await fetchConditional<{ x: number }>('https://kitsu.io/api/edge/episodes', { source: 'kitsu' });
    expect(isFetcherResult(r)).toBe(true);
    expect(isFetchedResult(r)).toBe(true);
    expect(r).toMatchObject({
      data: { x: 1 },
      validator: { etag: 'W/"abc"', lastModified: 'Wed, 01 Jan 2025 00:00:00 GMT' },
    });
    const cfg = request.mock.calls[0][0];
    expect(cfg.headers['If-None-Match']).toBeUndefined();
    expect(cfg.validateStatus(304)).toBe(true);
    expect(cfg.validateStatus(404)).toBe(false);
    expect(cfg.timeout).toBe(8000);
    expect(metric).not.toHaveBeenCalledWith('conditional_request_sent', expect.anything());
  });

  it('sends If-None-Match / If-Modified-Since and maps 304 to notModified', async () => {
    request.mockResolvedValueOnce({ status: 304, data: '', headers: {} });
    const prev = { validator: { etag: 'W/"abc"', lastModified: 'Wed, 01 Jan 2025 00:00:00 GMT' } };
    const r = await fetchConditional('https://api.aniskip.com/v2/x', { source: 'aniskip' }, prev);
    expect(isNotModifiedResult(r)).toBe(true);
    expect(r).toMatchObject({ validator: prev.validator });
    expect((r as { data?: unknown }).data).toBeUndefined();
    const cfg = request.mock.calls[0][0];
    expect(cfg.headers['If-None-Match']).toBe('W/"abc"');
    expect(cfg.headers['If-Modified-Since']).toBe('Wed, 01 Jan 2025 00:00:00 GMT');
    expect(metric).toHaveBeenCalledWith('conditional_request_sent', expect.objectContaining({ source: 'aniskip' }));
    expect(metric).toHaveBeenCalledWith('conditional_not_modified', expect.objectContaining({ source: 'aniskip' }));
  });

  it('a 304 counts as success for source health', async () => {
    for (let i = 0; i < 3; i++) markFailure('kitsu');
    expect(getSourceHealth('kitsu')).toBe('degraded');
    request.mockResolvedValueOnce({ status: 304, data: '', headers: { etag: 'W/"new"' } });
    const r = await fetchConditional('u', { source: 'kitsu' }, { validator: { etag: 'W/"old"' } });
    expect(isNotModifiedResult(r)).toBe(true);
    expect(r).toMatchObject({ validator: { etag: 'W/"new"' } });
    expect(getSourceHealth('kitsu')).toBe('healthy');
  });

  it('returns the Jikan Expires header as an expiresAt hint', async () => {
    const expires = new Date(Date.now() + 3600_000);
    request.mockResolvedValueOnce({
      status: 200,
      data: { data: [] },
      headers: { etag: '"md5"', expires: expires.toUTCString() },
    });
    const r = await fetchConditional('https://api.jikan.moe/v4/anime/1/forum', { source: 'jikan' });
    expect(isFetchedResult(r)).toBe(true);
    if (isFetchedResult<unknown>(r)) {
      expect((r as { hints?: { expiresAt?: number } }).hints?.expiresAt).toBe(Math.floor(expires.getTime() / 1000) * 1000);
      expect((r as { validator?: unknown }).validator).toEqual({ etag: '"md5"' });
    }
  });

  it('does not return an Expires hint for sources without expiresHint', async () => {
    request.mockResolvedValueOnce({
      status: 200,
      data: {},
      headers: { expires: new Date(Date.now() + 3600_000).toUTCString() },
    });
    const r = await fetchConditional('u', { source: 'kitsu' });
    expect((r as { hints?: unknown }).hints).toBeUndefined();
  });
});
