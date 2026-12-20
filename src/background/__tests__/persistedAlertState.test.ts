import { parsePersistedAlertState } from '../persistedAlertState';

const blob = (slices: Record<string, unknown>) =>
  JSON.stringify(Object.fromEntries(Object.entries(slices).map(([k, v]) => [k, JSON.stringify(v)])));

describe('parsePersistedAlertState', () => {
  it('reads settings and visible watchlist items from the persist:root blob', () => {
    const out = parsePersistedAlertState(
      blob({
        settings: { newEpisodeAlerts: true, alarmStyleAlerts: true, titleLanguage: 'romaji' },
        watchlist: {
          items: [
            { malId: 1, status: 'watching', title: 'a' },
            { malId: 2, status: 'plan', hidden: true },
            { malId: 3 },
            { malId: 'x' },
            null,
          ],
        },
        _persist: { version: -1, rehydrated: true },
      })
    );
    expect(out).toEqual({
      enabled: true,
      style: 'alarm',
      titleLanguage: 'romaji',
      watchlist: [{ malId: 1, status: 'watching' }, { malId: 3, status: undefined }],
    });
  });

  it('defaults to disabled on missing or corrupt data', () => {
    const off = { enabled: false, style: 'quiet', titleLanguage: 'english', watchlist: [] };
    expect(parsePersistedAlertState(null)).toEqual(off);
    expect(parsePersistedAlertState('not json')).toEqual(off);
    expect(parsePersistedAlertState('[]')).toEqual(off);
    expect(parsePersistedAlertState(JSON.stringify({ settings: '{bad', watchlist: '"str"' }))).toEqual(off);
  });

  it('only treats a literal true as enabled', () => {
    expect(parsePersistedAlertState(blob({ settings: { newEpisodeAlerts: 'yes' } })).enabled).toBe(false);
  });
});
