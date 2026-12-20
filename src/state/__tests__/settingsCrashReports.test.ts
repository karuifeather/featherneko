// Jest cannot load RTK's ESM immer build here; minimal createSlice stand-in (mutating a clone).
jest.mock('@reduxjs/toolkit', () => ({
  createSlice: ({ name, initialState, reducers, extraReducers }: any) => {
    const actions: Record<string, any> = {};
    Object.keys(reducers).forEach((k) => {
      actions[k] = (payload: unknown) => ({ type: `${name}/${k}`, payload });
    });
    const extra: Record<string, any> = {};
    extraReducers?.({ addCase: (type: string, fn: any) => (extra[type] = fn) });
    const reducer = (state: any = initialState, action: any) => {
      const own = String(action.type).startsWith(`${name}/`) ? reducers[String(action.type).split('/')[1]] : undefined;
      const fn = own ?? extra[action.type];
      if (!fn) return state;
      const draft = JSON.parse(JSON.stringify(state));
      fn(draft, action);
      return draft;
    };
    return { actions, reducer };
  },
}));

import { REHYDRATE } from 'redux-persist';
import reducer, { setCrashReportsEnabled } from '../settingsSlice';

describe('settings.crashReportsEnabled', () => {
  const init = reducer(undefined, { type: '@@init' });

  it('is off by default', () => {
    expect(init.crashReportsEnabled).toBe(false);
  });

  it('toggles', () => {
    expect(reducer(init, setCrashReportsEnabled(true)).crashReportsEnabled).toBe(true);
  });

  it('survives rehydration and defaults to off for older persisted state', () => {
    const on = reducer(init, { type: REHYDRATE, key: 'root', payload: { settings: { crashReportsEnabled: true } } });
    expect(on.crashReportsEnabled).toBe(true);
    const legacy = reducer(init, { type: REHYDRATE, key: 'root', payload: { settings: { theme: 'dark' } } });
    expect(legacy.crashReportsEnabled).toBe(false);
  });
});
