import {
  selectAlertMalIds,
  detectNewEpisodes,
  buildDesiredAlerts,
  planAlertSync,
  syncEpisodeAlerts,
  type AiringMedia,
} from '../episodeAlerts';

const m = (id: number, mal: number, at: number, ep = 3): AiringMedia => ({
  id,
  idMal: mal,
  title: { romaji: `R${id}`, english: null },
  nextAiringEpisode: { airingAt: at, episode: ep },
});

describe('episodeAlerts', () => {
  it('selects watching/plan, dedupes, excludes completed/dropped', () => {
    expect(
      selectAlertMalIds([
        { malId: 2, status: 'watching' },
        { malId: 1 },
        { malId: 1, status: 'plan' },
        { malId: 3, status: 'completed' },
        { malId: 4, status: 'dropped' },
      ])
    ).toEqual([1, 2]);
    expect(selectAlertMalIds(undefined)).toEqual([]);
  });

  it('builds future, sorted, capped, deduped alerts', () => {
    const out = buildDesiredAlerts([m(1, 11, 300), m(2, 22, 100), m(3, 33, 50), m(4, 44, 200), m(1, 11, 300)], [11, 22, 33], 60, 2);
    expect(out.map((o) => o.key)).toEqual(['2:3', '1:3']);
    expect(out[0].title).toBe('R2');
  });

  it('plans diff and cancels duplicates/stale', () => {
    const d = buildDesiredAlerts([m(1, 11, 300), m(2, 22, 400)], [11, 22], 0);
    const plan = planAlertSync(d, [
      { notificationId: 'a', key: '1:3', airingAt: 300 },
      { notificationId: 'b', key: '1:3', airingAt: 300 },
      { notificationId: 'c', key: '9:1', airingAt: 300 },
    ]);
    expect(plan.toSchedule.map((x) => x.key)).toEqual(['2:3']);
    expect(plan.toCancel).toEqual(['b', 'c']);
  });

  it('plans reschedule when an airing time shifts', () => {
    const d = buildDesiredAlerts([m(1, 11, 360), m(2, 22, 400)], [11, 22], 0);
    const plan = planAlertSync(d, [
      { notificationId: 'a', key: '1:3', airingAt: 300 },
      { notificationId: 'b', key: '2:3', airingAt: 400 },
    ]);
    expect(plan.toCancel).toEqual(['a']);
    expect(plan.toSchedule).toEqual([expect.objectContaining({ key: '1:3', airingAt: 360 })]);
  });

  it('replaces legacy alerts that carry no airing time', () => {
    const d = buildDesiredAlerts([m(1, 11, 300)], [11], 0);
    const plan = planAlertSync(d, [{ notificationId: 'old', key: '1:3' }]);
    expect(plan.toCancel).toEqual(['old']);
    expect(plan.toSchedule.map((x) => x.key)).toEqual(['1:3']);
  });

  it('leaves matching alerts alone and keeps one of duplicated matches', () => {
    const d = buildDesiredAlerts([m(1, 11, 300)], [11], 0);
    expect(planAlertSync(d, [{ notificationId: 'a', key: '1:3', airingAt: 300 }])).toEqual({
      toSchedule: [],
      toCancel: [],
    });
    const dup = planAlertSync(d, [
      { notificationId: 'x', key: '1:3', airingAt: 200 },
      { notificationId: 'a', key: '1:3', airingAt: 300 },
      { notificationId: 'b', key: '1:3', airingAt: 300 },
    ]);
    expect(dup).toEqual({ toSchedule: [], toCancel: ['x', 'b'] });
  });

  it('schedules new episodes beyond the previous window and cancels everything when nothing is wanted', () => {
    const d = buildDesiredAlerts([m(1, 11, 300, 4)], [11], 0);
    const plan = planAlertSync(d, [{ notificationId: 'a', key: '1:3', airingAt: 200 }]);
    expect(plan).toEqual({ toSchedule: [expect.objectContaining({ key: '1:4' })], toCancel: ['a'] });
    expect(planAlertSync([], [{ notificationId: 'a', key: '1:3', airingAt: 200 }]).toCancel).toEqual(['a']);
  });

  it('sync schedules when enabled and cancels all when disabled', async () => {
    const schedule = jest.fn(async () => {});
    const cancel = jest.fn(async () => {});
    const deps = {
      fetchMedia: jest.fn(async () => [m(1, 11, 1000)]),
      listScheduled: jest.fn(async () => [{ notificationId: 'x', key: '5:1' }]),
      schedule,
      cancel,
      now: () => 0,
    };
    await syncEpisodeAlerts(true, [{ malId: 11, status: 'watching' }], deps);
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledWith('x');
    schedule.mockClear();
    cancel.mockClear();
    await syncEpisodeAlerts(false, [{ malId: 11 }], deps);
    expect(schedule).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledWith('x');
    expect(deps.fetchMedia).toHaveBeenCalledTimes(1);
  });

  it('detectNewEpisodes: baseline on first sight, notifies on advance, ignores unchanged', () => {
    // next ep 4 => ep 3 is the latest aired
    const first = detectNewEpisodes([m(1, 11, 900, 4)], [11], {});
    expect(first.fresh).toEqual([]);
    expect(first.baseline).toEqual({ '11': 3 });

    const same = detectNewEpisodes([m(1, 11, 900, 4)], [11], { '11': 3 });
    expect(same.fresh).toEqual([]);
    expect(same.baseline).toEqual({});

    const next = detectNewEpisodes([m(1, 11, 1500, 5)], [11], { '11': 3 });
    expect(next.fresh).toHaveLength(1);
    expect(next.fresh[0]).toMatchObject({ malId: 11, episode: 4, title: 'R1' });
    expect(next.baseline).toEqual({ '11': 4 });
  });

  it('detectNewEpisodes: skips non-watchlist shows and episode 1 upcoming', () => {
    const out = detectNewEpisodes([m(1, 11, 900, 1), m(2, 22, 900, 6)], [11], {});
    expect(out.fresh).toEqual([]);
    expect(out.baseline).toEqual({});
  });

  it('syncEpisodeAlerts: feeds onMedia even when alerts are disabled, schedules nothing', async () => {
    const onMedia = jest.fn();
    const schedule = jest.fn();
    const res = await syncEpisodeAlerts(false, [{ malId: 11, status: 'watching' }], {
      fetchMedia: async () => [m(1, 11, 900, 4)],
      onMedia,
      listScheduled: async () => [],
      schedule,
      cancel: async () => {},
    });
    expect(onMedia).toHaveBeenCalledTimes(1);
    expect(schedule).not.toHaveBeenCalled();
    expect(res).toEqual({ scheduled: 0, cancelled: 0 });
  });
});
