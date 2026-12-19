import { isGranted, scheduleEpisodeReminder, cancelEpisodeReminder } from '../reminders';

describe('reminders', () => {
  it('isGranted', () => {
    expect(isGranted({ granted: true })).toBe(true);
    expect(isGranted({ status: 'granted' })).toBe(true);
    expect(isGranted({ status: 'denied' })).toBe(false);
    expect(isGranted(null)).toBe(false);
  });
  it('rejects past air times', async () => {
    const r = await scheduleEpisodeReminder({ title: 'x', episode: 1, airingAtUnix: 1 });
    expect(r.ok).toBe(false);
  });
  it('cancel without id is a no-op', async () => {
    await expect(cancelEpisodeReminder(undefined)).resolves.toBeUndefined();
  });
});
