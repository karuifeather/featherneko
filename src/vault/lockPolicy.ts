/** Pure helpers for the vault lock UI/route policy (unit-testable without react-native). */

/** True while the focused route is inside the vault group: `/(root)/vault/...` => ['(root)','vault',...]. */
export function isInVaultSegments(segments: readonly string[]): boolean {
  return segments.includes('vault');
}

/** What the header lock icon does for the current state. */
export function lockIconAction(unlocked: boolean): 'lock' | 'unlock' {
  return unlocked ? 'lock' : 'unlock';
}

/** Minimal controller surface used by the icon handler. */
export interface LockLike {
  isUnlocked: () => boolean;
  lock: () => void;
  unlockWithDevice: () => Promise<boolean>;
}

/**
 * Header icon press. Unlocked => lock now and leave the vault (so the gate does not immediately
 * re-prompt). Locked => start device unlock. Returns the action taken.
 */
export async function pressLockIcon(l: LockLike, leave: () => void): Promise<'lock' | 'unlock'> {
  const a = lockIconAction(l.isUnlocked());
  if (a === 'lock') {
    l.lock();
    leave();
  } else {
    await l.unlockWithDevice();
  }
  return a;
}
