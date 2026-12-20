// RTK's ESM build doesn't load under this jest setup (see vaultSlice.test): minimal createSlice.
jest.mock('@reduxjs/toolkit', () => ({
  createSlice: ({ name, initialState, reducers, extraReducers }: any) => {
    const actions: Record<string, any> = {};
    Object.keys(reducers).forEach((k) => {
      actions[k] = (payload?: unknown) => ({ type: `${name}/${k}`, payload });
    });
    const cases: Record<string, any> = {};
    extraReducers?.({ addCase: (t: string, fn: any) => (cases[t] = fn) });
    const reducer = (state: any = initialState, action: any) => {
      const [prefix, key] = String(action.type).split('/');
      const fn = prefix === name ? reducers[key] : cases[action.type];
      if (!fn) return state;
      const draft = JSON.parse(JSON.stringify(state));
      const out = fn(draft, action);
      return out === undefined ? draft : out;
    };
    return { actions, reducer };
  },
}));

import { REHYDRATE } from 'redux-persist';
import reducer, {
  resetShowPlaybackPrefs,
  selectShowPlaybackOverride,
  setShowPlaybackPref,
  selectAutoDownloadPrefs,
  setAutoDownloadPrefs,
  setAutoDownloadShow,
} from '@/state/settingsSlice';
import { DEFAULT_AUTO_DOWNLOAD_PREFS } from '@/downloads/autoDownload';

const init = () => reducer(undefined, { type: '@@init' });

describe('settings.autoDownload', () => {
  it('is off by default', () => {
    expect(init().autoDownload).toEqual(DEFAULT_AUTO_DOWNLOAD_PREFS);
  });

  it('updates prefs and per-show opt-in', () => {
    let s = reducer(init(), setAutoDownloadPrefs({ enabled: true, maxQueued: 3, scope: 'selected' }));
    s = reducer(s, setAutoDownloadShow({ malId: 42, enabled: true }));
    expect(s.autoDownload).toMatchObject({ enabled: true, maxQueued: 3, scope: 'selected', wifiOnly: true });
    expect(s.autoDownload.shows).toEqual({ '42': true });
    s = reducer(s, setAutoDownloadShow({ malId: 42, enabled: false }));
    expect(s.autoDownload.shows).toEqual({});
  });

  it('survives rehydration (the settings REHYDRATE handler restores it)', () => {
    const persisted = { autoDownload: { enabled: true, wifiOnly: false, shows: { '7': true } } };
    const s = reducer(init(), { type: REHYDRATE, key: 'root', payload: { settings: persisted } } as never);
    expect(s.autoDownload).toEqual({ ...DEFAULT_AUTO_DOWNLOAD_PREFS, enabled: true, wifiOnly: false, shows: { '7': true } });
  });

  it('rehydrates legacy state without the field to defaults', () => {
    const s = reducer(init(), { type: REHYDRATE, key: 'root', payload: { settings: { theme: 'light' } } } as never);
    expect(s.autoDownload).toEqual(DEFAULT_AUTO_DOWNLOAD_PREFS);
  });

  it('selector fills defaults for missing state', () => {
    expect(selectAutoDownloadPrefs({})).toEqual(DEFAULT_AUTO_DOWNLOAD_PREFS);
  });
});

describe('settings.showPlayback', () => {
  it('saves, clears and resets per-show overrides', () => {
    let s = reducer(init(), setShowPlaybackPref({ malId: 5, patch: { speed: 1.5 } }));
    s = reducer(s, setShowPlaybackPref({ malId: 5, patch: { subtitle: { off: true } } }));
    expect(s.showPlayback).toEqual({ '5': { speed: 1.5, subtitle: { off: true } } });
    expect(selectShowPlaybackOverride({ settings: s }, 5)).toEqual({ speed: 1.5, subtitle: { off: true } });
    expect(selectShowPlaybackOverride({ settings: s }, 6)).toBeUndefined();
    s = reducer(s, resetShowPlaybackPrefs(5));
    expect(s.showPlayback).toEqual({});
  });

  it('ignores invalid ids and survives rehydration (junk dropped)', () => {
    expect(reducer(init(), setShowPlaybackPref({ malId: 0, patch: { speed: 2 } })).showPlayback).toEqual({});
    const persisted = { showPlayback: { '9': { audio: 'dub' }, x: { speed: 2 } } };
    const s = reducer(init(), { type: REHYDRATE, key: 'root', payload: { settings: persisted } } as never);
    expect(s.showPlayback).toEqual({ '9': { audio: 'dub' } });
  });
});
