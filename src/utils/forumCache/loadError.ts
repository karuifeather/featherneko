import { classifyNetError } from '@/cache/net/netErrors';

/** Longest we make the user wait on the discussion list before showing the retry state. */
export const FORUM_LOAD_DEADLINE_MS = 9000;

export class ForumDeadlineError extends Error {
  constructor() {
    super('Discussion request timed out');
    this.name = 'ForumDeadlineError';
  }
}

/** Reject with ForumDeadlineError if `p` hasn't settled in `ms`. The underlying work keeps going. */
export function withDeadline<T>(p: Promise<T>, ms: number = FORUM_LOAD_DEADLINE_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new ForumDeadlineError()), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

/** Only a genuine network failure blames the user's connection; timeouts mean the service is slow. */
export function forumErrorMessage(err: unknown): string {
  if (!(err instanceof ForumDeadlineError) && classifyNetError(err).kind === 'connection') {
    return "Couldn't connect. Check your internet connection and try again.";
  }
  return 'The discussion service (MyAnimeList / Jikan) is slow or unavailable right now. Try again in a moment.';
}
