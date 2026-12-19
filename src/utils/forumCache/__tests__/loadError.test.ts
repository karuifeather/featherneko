import { withDeadline, forumErrorMessage, ForumDeadlineError } from '../loadError';

describe('withDeadline', () => {
  it('rejects with ForumDeadlineError when too slow', async () => {
    await expect(withDeadline(new Promise(() => {}), 10)).rejects.toBeInstanceOf(ForumDeadlineError);
  });
  it('passes through results and errors', async () => {
    await expect(withDeadline(Promise.resolve(1), 50)).resolves.toBe(1);
    await expect(withDeadline(Promise.reject(new Error('x')), 50)).rejects.toThrow('x');
  });
});

describe('forumErrorMessage', () => {
  it('blames the service on timeouts', () => {
    expect(forumErrorMessage(new ForumDeadlineError())).toMatch(/slow or unavailable/);
    expect(forumErrorMessage({ code: 'ECONNABORTED' })).toMatch(/Jikan/);
    expect(forumErrorMessage({ response: { status: 503 } })).toMatch(/Jikan/);
  });
  it('blames the connection only for network errors', () => {
    expect(forumErrorMessage({ code: 'ERR_NETWORK' })).toMatch(/internet connection/);
  });
});
