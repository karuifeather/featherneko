/**
 * Back-compat re-exports — prefer `@/utils/torrent/*` for new code.
 */

export {
  buildAnimeSearchQuery,
  buildAnimeSearchQueries,
} from '@/utils/torrent/queries';

export { extractHashFromMagnet } from '@/utils/torrent/hash';

export {
  parseNyaaHtml,
  searchNyaa,
  nyaaPageHasNext,
} from '@/utils/torrent/providers/nyaa';

export type { TorrentResult } from '@/utils/torrent/types';
