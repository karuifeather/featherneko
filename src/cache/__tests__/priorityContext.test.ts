import { getAmbientPriority, runWithPriority } from '../net/priorityContext';

describe('priorityContext', () => {
  it('is undefined by default and scoped to the callback', () => {
    expect(getAmbientPriority()).toBeUndefined();
    const seen = runWithPriority('background', () => getAmbientPriority());
    expect(seen).toBe('background');
    expect(getAmbientPriority()).toBeUndefined();
  });

  it('restores the previous value after a throw', () => {
    expect(() =>
      runWithPriority('background', () => {
        throw new Error('x');
      })
    ).toThrow();
    expect(getAmbientPriority()).toBeUndefined();
  });
});
