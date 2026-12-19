import {
  getProviderTier,
  orderProviders,
  pruneHealth,
  recordProviderResult,
  FAILURE_TTL_MS,
} from '../providerHealth';
import { aniskipUrl, parseAniskipResponse } from '../aniskip';

describe('provider health ordering', () => {
  const now = 1_000_000_000_000;
  const ids = ['anineko', 'anizone', 'reanime', 'anikoto', 'kaa'];

  it('puts known failing providers last with no history', () => {
    expect(orderProviders(ids, {}, now)).toEqual(['anizone', 'anikoto', 'kaa', 'anineko', 'reanime']);
  });

  it('proven providers first, most recent first; self-heals known-bad', () => {
    let h = recordProviderResult({}, 'kaa', true, now - 1000);
    h = recordProviderResult(h, 'reanime', true, now - 10);
    expect(orderProviders(ids, h, now).slice(0, 2)).toEqual(['reanime', 'kaa']);
  });

  it('recent failure demotes, expires after TTL, success resets', () => {
    let h = recordProviderResult({}, 'anizone', false, now - 1000);
    expect(getProviderTier('anizone', h, now)).toBe(2);
    expect(getProviderTier('anizone', h, now + FAILURE_TTL_MS + 1)).toBe(1);
    h = recordProviderResult(h, 'anizone', true, now);
    expect(getProviderTier('anizone', h, now)).toBe(0);
    expect(pruneHealth({ x: { successes: 0, failures: 1, lastFailureAt: now - FAILURE_TTL_MS - 5 } }, now)).toEqual({});
  });
});

describe('aniskip', () => {
  it('builds v2 url', () => {
    expect(aniskipUrl(21, 3)).toContain('/v2/skip-times/21/3?types[]=op');
  });
  it('parses and sorts valid segments, drops junk', () => {
    const out = parseAniskipResponse({
      results: [
        { skipType: 'ed', interval: { startTime: 1300, endTime: 1400 } },
        { skipType: 'op', interval: { startTime: 85.5, endTime: 175 } },
        { skipType: 'bogus', interval: { startTime: 1, endTime: 2 } },
        { skipType: 'recap', interval: { startTime: 50, endTime: 10 } },
      ],
    });
    expect(out).toEqual([
      { type: 'op', start: 85.5, end: 175 },
      { type: 'ed', start: 1300, end: 1400 },
    ]);
    expect(parseAniskipResponse(null)).toEqual([]);
    expect(parseAniskipResponse({ results: 'x' })).toEqual([]);
  });
});
