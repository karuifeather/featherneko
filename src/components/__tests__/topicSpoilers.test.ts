jest.mock('@/cache', () => ({ get: jest.fn(), set: jest.fn() }));
jest.mock('@/cache/fetchWithSourceHealth', () => ({ fetchWithStaleFallback: jest.fn() }));
jest.mock('@/cache/source/sourceHealth', () => ({ markRateLimited: jest.fn() }));
jest.mock('@/content/rich-text', () => ({ RichContent: () => null }));
jest.mock('@/hooks/useThemeColors', () => ({ useThemeColors: () => ({}) }));
jest.mock('../../utils/malClient', () => ({ __esModule: true, default: class {} }));

import { getMentionedEpisode } from '../topic';

describe('getMentionedEpisode', () => {
  it('finds the highest referenced episode', () => {
    expect(getMentionedEpisode('Episode 12 was wild, better than ep 3')).toBe(12);
    expect(getMentionedEpisode('eps 3-5 are slow')).toBe(5);
    expect(getMentionedEpisode('ep.8!')).toBe(8);
  });
  it('returns null when no episode is mentioned', () => {
    expect(getMentionedEpisode('great animation')).toBeNull();
    expect(getMentionedEpisode('')).toBeNull();
  });
});
