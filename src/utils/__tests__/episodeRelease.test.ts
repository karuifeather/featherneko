import { isAnimeUnreleased, isEpisodeReleased } from '../episodeRelease';

const NOW = new Date('2026-12-17T12:00:00Z').getTime();

describe('isEpisodeReleased', () => {
  it('blocks every episode of a NOT_YET_RELEASED anime, even with no airdate', () => {
    expect(isEpisodeReleased({ status: 'NOT_YET_RELEASED' }, 1, undefined, NOW)).toBe(false);
    expect(isEpisodeReleased({ status: 'NOT_YET_RELEASED' }, 1, '2020-01-01', NOW)).toBe(false);
  });
  it('treats finished anime without airdates as released', () => {
    expect(isEpisodeReleased({ status: 'FINISHED' }, 5, '', NOW)).toBe(true);
  });
  it('uses the airdate when present', () => {
    expect(isEpisodeReleased({ status: 'RELEASING' }, 3, '2026-12-20', NOW)).toBe(false);
    expect(isEpisodeReleased({ status: 'RELEASING' }, 3, '2026-12-10', NOW)).toBe(true);
  });
  it('locks episodes at/after nextAiringEpisode for RELEASING anime with no airdate', () => {
    const a = { status: 'RELEASING', nextAiringEpisode: { episode: 8 } };
    expect(isEpisodeReleased(a, 7, undefined, NOW)).toBe(true);
    expect(isEpisodeReleased(a, 8, undefined, NOW)).toBe(false);
    expect(isEpisodeReleased(a, 12, undefined, NOW)).toBe(false);
  });
  it('is permissive when nothing is known', () => {
    expect(isEpisodeReleased(null, 1, undefined, NOW)).toBe(true);
  });
});

describe('isAnimeUnreleased', () => {
  it('detects a future start date when status is missing', () => {
    expect(isAnimeUnreleased({ startDate: { year: 2027, month: 4 } }, NOW)).toBe(true);
    expect(isAnimeUnreleased({ startDate: { year: 2020 } }, NOW)).toBe(false);
  });
});
