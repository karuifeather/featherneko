import { rewriteIncomingPath } from '@/utils/shareLinks';

/**
 * Incoming deep links (cold start and while running). Only the short share alias
 * featherneko://anime/<id> is rewritten to the details route; every other path, including the
 * OAuth callbacks, passes through unchanged.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    return rewriteIncomingPath(path);
  } catch {
    return path;
  }
}
