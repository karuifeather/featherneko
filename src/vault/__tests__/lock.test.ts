import { createVaultLock, MAX_FREE_ATTEMPTS, throttleSeconds } from '../lock';

function make(over: any = {}) {
  let t = 1000;
  const timers: Array<{ fn: () => void; at: number; id: number }> = [];
  let id = 0;
  const mem = new Map<string, string>();
  const auth = { available: jest.fn(async () => true), authenticate: jest.fn(async () => true) };
  const lock = createVaultLock({
    now: () => t,
    setTimer: (fn, ms) => { timers.push({ fn, at: t + ms, id: ++id }); return id; },
    clearTimer: (h) => { const i = timers.findIndex((x) => x.id === h); if (i >= 0) timers.splice(i, 1); },
    rand: (n) => new Uint8Array(n).map((_, i) => i + 1),
    store: { get: async (k) => mem.get(k) ?? null, set: async (k, v) => { mem.set(k, v); }, del: async (k) => { mem.delete(k); } },
    auth, idleMs: 120000, pinIterations: 5, ...over,
  });
  const advance = (ms: number) => { t += ms; timers.filter((x) => x.at <= t).forEach((x) => { timers.splice(timers.indexOf(x), 1); x.fn(); }); };
  return { lock, auth, advance, mem, timers };
}

describe('vault lock', () => {
  it('starts locked; device auth unlocks, failure keeps locked', async () => {
    const { lock, auth } = make();
    expect(lock.isUnlocked()).toBe(false);
    auth.authenticate.mockResolvedValueOnce(false);
    expect(await lock.unlockWithDevice()).toBe(false);
    expect(lock.isUnlocked()).toBe(false);
    expect(await lock.unlockWithDevice()).toBe(true);
    expect(lock.isUnlocked()).toBe(true);
  });

  it('does not authenticate when device auth is unavailable', async () => {
    const { lock, auth } = make();
    auth.available.mockResolvedValue(false);
    expect(await lock.unlockWithDevice()).toBe(false);
    expect(auth.authenticate).not.toHaveBeenCalled();
  });

  it('re-locks after idle timeout; touch postpones it; lock() clears timer', async () => {
    const { lock, advance, timers } = make();
    await lock.unlockWithDevice();
    advance(100000);
    lock.touch();
    advance(100000);
    expect(lock.isUnlocked()).toBe(true);
    advance(21000);
    expect(lock.isUnlocked()).toBe(false);
    await lock.unlockWithDevice();
    lock.lock();
    expect(timers).toHaveLength(0);
  });

  it('notifies subscribers', async () => {
    const { lock } = make();
    const fn = jest.fn();
    const off = lock.subscribe(fn);
    await lock.unlockWithDevice();
    lock.lock();
    expect(fn).toHaveBeenCalledTimes(2);
    off();
  });

  it('PIN: validates format, stores hash only, unlocks, throttles after repeated failures', async () => {
    const { lock, mem, advance } = make();
    expect(await lock.setPin('12')).toBe(false);
    expect(await lock.setPin('abcd')).toBe(false);
    expect(await lock.setPin('1234')).toBe(true);
    expect(mem.get('vault.pin.v1')).not.toContain('1234');
    for (let i = 0; i < MAX_FREE_ATTEMPTS; i++) expect(await lock.unlockWithPin('0000')).toBe('wrong');
    expect(await lock.unlockWithPin('1234')).toBe('throttled');
    expect(lock.isUnlocked()).toBe(false);
    advance(throttleSeconds(MAX_FREE_ATTEMPTS) * 1000 + 1);
    expect(await lock.unlockWithPin('1234')).toBe('ok');
    expect(lock.isUnlocked()).toBe(true);
  });

  it('no-pin result and reset', async () => {
    const { lock } = make();
    expect(await lock.unlockWithPin('1234')).toBe('no-pin');
    await lock.setPin('1234');
    await lock.unlockWithPin('1234');
    await lock.reset();
    expect(lock.isUnlocked()).toBe(false);
    expect(await lock.hasPin()).toBe(false);
  });
});
