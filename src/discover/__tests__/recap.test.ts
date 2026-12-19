import { isRecap } from '../filters';
import { card } from '../testFixtures';

describe('isRecap', () => {
  it.each([
    ['Mobile Suit Gundam: Recap Movie', 'MOVIE', ''],
    ['Some Show: Soushuuhen', 'MOVIE', ''],
    ['Show Movie: Digest Edition', 'MOVIE', ''],
    ['Show: The Movie', 'MOVIE', 'A compilation film that recaps the first season.'],
    ['Show: Story', 'MOVIE', 'This film retells the events of the series in condensed form.'],
  ])('flags %s', (title, format, description) => {
    expect(isRecap(card(1, { title, format, description }))).toBe(true);
  });
  it('keeps normal titles', () => {
    expect(isRecap(card(2, { title: 'Violet Evergarden: The Movie', format: 'MOVIE', description: 'A new story.' }))).toBe(false);
    expect(isRecap(card(3, { title: 'Summary of a Dream', format: 'TV', description: 'recap of events' }))).toBe(false);
  });
});
