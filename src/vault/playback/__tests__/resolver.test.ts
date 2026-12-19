import { createBreaker } from '../breaker';
import { orderProviders, rankSources, resolveVaultEpisode } from '../resolver';
import { buildTitleCandidates } from '../titles';
import { VaultNoSourceError, type VaultProvider, type VaultProviderOutcome, type VaultResolveRequest } from '../types';

const req: VaultResolveRequest = { anilistId: 1, titles: ['Alpha', 'Beta', 'Gamma'], episode: 1 };
const okOutcome = (label = '720p'): VaultProviderOutcome => ({
  status: 'ok',
  sources: [{ url: `https://x/${label}.m3u8`, type: 'hls', label, audio: 'sub' }],
});

function fake(id: string, fn: VaultProvider['resolve'], extra: Partial<VaultProvider> = {}): VaultProvider {
  return { id, name: id.toUpperCase(), resolve: fn, ...extra };
}

describe('resolveVaultEpisode', () => {
  it('fails over to the next provider on error and on empty', async () => {
    const a = fake('a', jest.fn(async () => { throw new Error('boom'); }));
    const b = fake('b', jest.fn(async () => ({ status: 'empty' } as const)));
    const c = fake('c', jest.fn(async () => okOutcome()));
    const r = await resolveVaultEpisode(req, { providers: [a, b, c], breaker: createBreaker() });
    expect(r.providerId).toBe('c');
    expect(r.attempts.map((x) => `${x.providerId}:${x.status}`).sort()).toEqual(['a:error', 'b:empty', 'c:ok']);
  });

  it('honours priority order, disabled and exclude lists', async () => {
    const calls: string[] = [];
    const mk = (id: string) => fake(id, async () => { calls.push(id); return okOutcome(id); });
    const r = await resolveVaultEpisode(req, {
      providers: [mk('a'), mk('b'), mk('c')],
      order: ['c', 'b', 'a'],
      disabled: ['c'],
      exclude: [],
      breaker: createBreaker(),
    });
    expect(r.providerId).toBe('b');
    expect(calls).toEqual(['b']);
    const r2 = await resolveVaultEpisode(req, { providers: [mk('a'), mk('b')], exclude: ['a'], breaker: createBreaker() });
    expect(r2.providerId).toBe('b');
  });

  it('manual preferred provider is the only one tried (and bypasses the breaker)', async () => {
    const breaker = createBreaker({ threshold: 1 });
    breaker.recordFailure('b');
    const a = fake('a', jest.fn(async () => okOutcome()));
    const b = fake('b', jest.fn(async () => okOutcome('1080p')));
    const r = await resolveVaultEpisode(req, { providers: [a, b], preferred: 'b', breaker });
    expect(r.providerId).toBe('b');
    expect(a.resolve).not.toHaveBeenCalled();
  });

  it('times out a hung provider and moves on', async () => {
    const hung = fake('hung', () => new Promise(() => {}));
    const good = fake('good', async () => okOutcome());
    const breaker = createBreaker();
    const r = await resolveVaultEpisode(req, { providers: [hung, good], timeoutMs: 30, hedgeMs: 5, breaker });
    expect(r.providerId).toBe('good');
    await new Promise((res) => setTimeout(res, 60));
    // a timed-out provider is not a success; abort of the loser is signalled
    expect(breaker.isOpen('hung')).toBe(false);
  });

  it('reports timeout status when everything hangs', async () => {
    const hung = fake('hung', () => new Promise(() => {}));
    await expect(
      resolveVaultEpisode(req, { providers: [hung], timeoutMs: 20, breaker: createBreaker() })
    ).rejects.toMatchObject({ name: 'VaultNoSourceError', attempts: [{ providerId: 'hung', status: 'timeout' }] });
  });

  it('unsupported never trips the breaker and yields no-source when alone', async () => {
    const breaker = createBreaker({ threshold: 1 });
    const u = fake('u', async () => ({ status: 'unsupported' } as const));
    await expect(resolveVaultEpisode(req, { providers: [u], breaker })).rejects.toBeInstanceOf(VaultNoSourceError);
    expect(breaker.isOpen('u')).toBe(false);
  });

  it('circuit breaker skips an open provider, then allows a probe after cooldown', async () => {
    let t = 0;
    const breaker = createBreaker({ now: () => t, threshold: 2, baseCooldownMs: 1000 });
    const flaky = fake('flaky', jest.fn(async () => { throw new Error('x'); }));
    const solid = fake('solid', async () => okOutcome());
    const opts = { providers: [flaky, solid], breaker, now: () => t, hedgeMs: 1000 };
    await resolveVaultEpisode(req, opts);
    await resolveVaultEpisode(req, opts);
    expect(breaker.isOpen('flaky')).toBe(true);
    (flaky.resolve as jest.Mock).mockClear();
    const r = await resolveVaultEpisode(req, opts);
    expect(flaky.resolve).not.toHaveBeenCalled();
    expect(r.attempts.find((a) => a.providerId === 'flaky')?.status).toBe('skipped-open');
    t += 1001;
    expect(breaker.isOpen('flaky')).toBe(false);
    await resolveVaultEpisode(req, opts);
    expect(flaky.resolve).toHaveBeenCalledTimes(1);
    // probe failed -> re-opened with a longer cooldown
    expect(breaker.isOpen('flaky')).toBe(true);
    expect(breaker.cooldownLeftMs('flaky')).toBe(2000);
  });

  it('force bypasses open circuits; success closes the circuit', async () => {
    const breaker = createBreaker({ threshold: 1 });
    breaker.recordFailure('a');
    const a = fake('a', async () => okOutcome());
    await expect(resolveVaultEpisode(req, { providers: [a], breaker })).rejects.toBeInstanceOf(VaultNoSourceError);
    const r = await resolveVaultEpisode(req, { providers: [a], breaker, force: true });
    expect(r.providerId).toBe('a');
    expect(breaker.isOpen('a')).toBe(false);
  });

  it('per-title providers are retried with each candidate title', async () => {
    const seen: string[][] = [];
    const p = fake(
      'p',
      async (r) => {
        seen.push(r.titles);
        return r.titles[0] === 'Gamma' ? okOutcome() : { status: 'empty' };
      },
      { titleMode: 'per-title' }
    );
    const r = await resolveVaultEpisode(req, { providers: [p], breaker: createBreaker() });
    expect(r.providerId).toBe('p');
    expect(seen).toEqual([['Alpha'], ['Beta'], ['Gamma']]);
  });

  it("'all' providers receive every title in one call", async () => {
    const p = fake('p', jest.fn(async () => okOutcome()));
    await resolveVaultEpisode(req, { providers: [p], breaker: createBreaker() });
    expect((p.resolve as jest.Mock).mock.calls[0][0].titles).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('registering a new fake provider needs zero resolver changes', async () => {
    const registry: VaultProvider[] = [fake('old', async () => ({ status: 'empty' } as const))];
    registry.push(fake('brand-new', async () => okOutcome('1080p'), { name: 'Brand New' }));
    const r = await resolveVaultEpisode(req, { providers: registry, breaker: createBreaker() });
    expect(r.providerId).toBe('brand-new');
    expect(r.providerName).toBe('Brand New');
  });

  it('ranks sources: requested audio first, then resolution', () => {
    const s = (label: string, audio: 'sub' | 'dub') => ({ url: label + audio, type: 'hls' as const, label, audio });
    const out = rankSources([s('480p', 'sub'), s('1080p', 'dub'), s('1080p', 'sub'), s('720p', 'sub')], 'sub');
    expect(out.map((x) => `${x.label}/${x.audio}`)).toEqual(['1080p/sub', '720p/sub', '480p/sub', '1080p/dub']);
  });

  it('orderProviders appends unknown ids in registry order', () => {
    const ps = ['a', 'b', 'c'].map((id) => fake(id, async () => okOutcome()));
    expect(orderProviders(ps, ['c']).map((p) => p.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('buildTitleCandidates', () => {
  it('orders english, romaji, native, synonyms; drops blanks and punctuation-only dupes', () => {
    expect(
      buildTitleCandidates({
        english: 'My Show',
        romaji: 'my  show!',
        native: '私のショー',
        synonyms: ['', 'Alt Name', null],
        hint: 'ALT NAME',
      })
    ).toEqual(['My Show', '私のショー', 'Alt Name']);
  });
});
