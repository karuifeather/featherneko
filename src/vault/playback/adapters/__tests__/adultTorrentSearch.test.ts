import { searchSukebei } from '../adultTorrentSearch';
import { torrentFetchText } from '@/utils/torrent/torrentFetch';

jest.mock('@/utils/torrent/torrentFetch', () => ({ torrentFetchText: jest.fn() }));
jest.mock('@/utils/localServer', () => ({ ensureLocalServerStarted: jest.fn(async () => {}) }));
jest.mock('@/utils/torrent/providers/nyaa', () => ({ parseNyaaHtml: jest.fn(() => [{ hash: 'h' }]) }));

it('queries sukebei anime category, no caching between calls', async () => {
  (torrentFetchText as jest.Mock).mockResolvedValue('<html/>');
  expect(await searchSukebei('abc')).toEqual([{ hash: 'h' }]);
  await searchSukebei('abc');
  expect(torrentFetchText).toHaveBeenCalledTimes(2);
  expect((torrentFetchText as jest.Mock).mock.calls[0][0]).toMatch(/^https:\/\/sukebei\.nyaa\.si\/\?.*c=1_1/);
  expect(await searchSukebei('  ')).toEqual([]);
});
