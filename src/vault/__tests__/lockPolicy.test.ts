import { createVaultLock } from '../lock';
import { isInVaultSegments, lockIconAction, pressLockIcon } from '../lockPolicy';

function make() {
  return createVaultLock({
    now: () => 0, setTimer: () => 1, clearTimer: () => {}, rand: (n) => new Uint8Array(n),
    store: { get: async () => null, set: async () => {}, del: async () => {} },
    auth: { available: async () => true, authenticate: async () => true }, pinIterations: 1,
  });
}

describe('lock state machine', () => {
  it('unlock -> lock() -> locked, notifies subscribers once', async () => {
    const l = make(); const cb = jest.fn(); l.subscribe(cb);
    await l.unlockWithDevice();
    expect(l.isUnlocked()).toBe(true);
    l.lock(); l.lock();
    expect(l.isUnlocked()).toBe(false);
    expect(cb).toHaveBeenCalledTimes(2);
  });
  it('exit (lock) then re-entry requires a fresh unlock', async () => {
    const l = make(); await l.unlockWithDevice(); l.lock();
    expect(l.isUnlocked()).toBe(false);
  });
});

describe('lock icon', () => {
  it('maps state to action', () => {
    expect(lockIconAction(true)).toBe('lock');
    expect(lockIconAction(false)).toBe('unlock');
  });
  it('toggle: unlocked press locks and leaves; locked press unlocks', async () => {
    const l = make(); const leave = jest.fn();
    await l.unlockWithDevice();
    expect(await pressLockIcon(l, leave)).toBe('lock');
    expect(l.isUnlocked()).toBe(false); expect(leave).toHaveBeenCalledTimes(1);
    expect(await pressLockIcon(l, leave)).toBe('unlock');
    expect(l.isUnlocked()).toBe(true); expect(leave).toHaveBeenCalledTimes(1);
  });
});

describe('segments', () => {
  it('detects vault group', () => {
    expect(isInVaultSegments(['(root)', 'vault', '(tabs)', 'discover'])).toBe(true);
    expect(isInVaultSegments(['(root)', 'vault', 'watch', '[id]'])).toBe(true);
    expect(isInVaultSegments(['(root)', '(tabs)', 'home'])).toBe(false);
  });
});
