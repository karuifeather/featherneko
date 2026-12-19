import { runSourceRequest } from '../net/sourceRequest';
import { getCacheMetricsSnapshot, resetSessionMetrics } from '../metrics';
import { resetSourceHealth } from '../source/sourceHealth';
import { resetSourceBudgets } from '../source/sourceBudget';

describe('sourceRequest per-host counting', () => {
  beforeEach(() => {
    resetSessionMetrics();
    resetSourceHealth();
    resetSourceBudgets();
  });
  afterAll(() => resetSourceBudgets());

  it('counts each dispatched request per source and host', async () => {
    await runSourceRequest({ source: 'aniskip', host: 'api.aniskip.com' }, async () => ({ headers: {} }));
    await runSourceRequest({ source: 'aniskip' }, async () => ({ headers: {} }));
    const s = getCacheMetricsSnapshot();
    expect(s.session.networkRequestsMade).toBe(2);
    expect(s.sources.aniskip.requests).toBe(2);
    expect(s.hosts['api.aniskip.com']).toBeGreaterThanOrEqual(1);
  });
});
