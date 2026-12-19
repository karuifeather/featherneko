import { parseEpisodeTopicMap, parseTopicIdFromForumUrl } from '../episodeForumTopic';

const row = (n: number, topic: number) =>
  `<tr class="episode-list-data"><td class="episode-number nowrap" data-raw="${n}">${n}</td>` +
  `<td class="episode-title"><a href="https://myanimelist.net/anime/20/Naruto/episode/${n}">T</a></td>` +
  `<td class="episode-forum nowrap"><a href="https://myanimelist.net/forum/?topicid=${topic}">Discuss</a></td></tr>`;

describe('parseEpisodeTopicMap', () => {
  it('maps episode number to forum topic id', () => {
    const html = `<table>${row(1, 99623)}${row(2, 99805)}</table>`;
    expect(parseEpisodeTopicMap(html)).toEqual({ 1: 99623, 2: 99805 });
  });
  it('ignores header-menu topic links outside episode rows', () => {
    const html = `<a href="/forum/?topicid=2284329">event</a><table>${row(5, 111)}</table>`;
    expect(parseEpisodeTopicMap(html)).toEqual({ 5: 111 });
  });
  it('returns empty for garbage', () => {
    expect(parseEpisodeTopicMap('')).toEqual({});
  });
});

describe('parseTopicIdFromForumUrl', () => {
  it('extracts topicid', () => {
    expect(parseTopicIdFromForumUrl('https://myanimelist.net/forum/?topicid=123456')).toBe(123456);
    expect(parseTopicIdFromForumUrl('nope')).toBeNull();
  });
});
