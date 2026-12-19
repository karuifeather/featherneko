import type { TorrentProviderId, TorrentProviderMeta, TorrentResult } from '@/utils/torrent/types';
import { searchAniDex } from './anidex';
import { searchAnimeTosho } from './animetosho';
import { searchEztv } from './eztv';
import { searchKickass } from './kickass';
import { searchLimeTorrents } from './limetorrents';
import { searchMagnetDl } from './magnetdl';
import { searchNyaa } from './nyaa';
import { searchPirateBay } from './piratebay';
import { searchRuTracker } from './rutracker';
import { searchSubsPlease } from './subsplease';
import { searchTokyoTosho } from './tokyotosho';
import { searchTorrentGalaxy } from './torrentgalaxy';

export type TorrentSearchFn = (query: string) => Promise<TorrentResult[]>;

export const TORRENT_PROVIDER_CATALOG: TorrentProviderMeta[] = [
  {
    id: 'nyaa',
    name: 'Nyaa.si',
    description: 'Anime torrents (subs, raws, batches)',
    defaultEnabled: true,
    implemented: true,
  },
  {
    id: 'animetosho',
    name: 'AnimeTosho',
    description: 'Aggregator mirroring Nyaa, AniDex, and more',
    defaultEnabled: true,
    implemented: true,
  },
  {
    id: 'subsplease',
    name: 'SubsPlease',
    description: 'Fast JSON API for seasonal anime releases',
    defaultEnabled: true,
    implemented: true,
  },
  {
    id: 'tokyotosho',
    name: 'Tokyo Toshokan',
    description: 'Anime library tracker and search',
    defaultEnabled: true,
    implemented: true,
  },
  {
    id: 'piratebay',
    name: 'The Pirate Bay',
    description: 'General indexer (anime category)',
    defaultEnabled: true,
    implemented: true,
  },
  {
    id: 'anidex',
    name: 'AniDex',
    description: 'Anime torrent index (availability varies by region)',
    defaultEnabled: false,
    implemented: true,
  },
  {
    id: 'limetorrents',
    name: 'LimeTorrents',
    description: 'Anime category search and RSS indexer',
    defaultEnabled: false,
    implemented: true,
  },
  {
    id: 'torrentgalaxy',
    name: 'TorrentGalaxy',
    description: 'Anime & video torrent search (TGx)',
    defaultEnabled: false,
    implemented: true,
  },
  {
    id: 'eztv',
    name: 'EZTV',
    description: 'TV & episodic series torrent search',
    defaultEnabled: false,
    implemented: true,
  },
  {
    id: 'kickass',
    name: 'KickassTorrents',
    description: 'General torrent search via KAT mirrors',
    defaultEnabled: false,
    implemented: true,
  },
  {
    id: 'magnetdl',
    name: 'MagnetDL',
    description: 'Magnet link search directory',
    defaultEnabled: false,
    implemented: true,
  },
  {
    id: 'rutracker',
    name: 'RuTracker',
    description: 'Russian tracker (may require session cookie/proxy)',
    defaultEnabled: false,
    implemented: true,
  },
];

export const DEFAULT_ENABLED_PROVIDERS: TorrentProviderId[] = TORRENT_PROVIDER_CATALOG.filter(
  (p) => p.defaultEnabled && p.implemented
).map((p) => p.id);

const SEARCH_BY_ID: Record<TorrentProviderId, TorrentSearchFn> = {
  nyaa: searchNyaa,
  animetosho: searchAnimeTosho,
  subsplease: searchSubsPlease,
  tokyotosho: searchTokyoTosho,
  piratebay: searchPirateBay,
  anidex: searchAniDex,
  limetorrents: searchLimeTorrents,
  torrentgalaxy: searchTorrentGalaxy,
  eztv: searchEztv,
  kickass: searchKickass,
  magnetdl: searchMagnetDl,
  rutracker: searchRuTracker,
};

export function getTorrentProviderSearch(id: TorrentProviderId): TorrentSearchFn | null {
  return SEARCH_BY_ID[id] ?? null;
}

export function getTorrentProviderMeta(id: TorrentProviderId): TorrentProviderMeta | undefined {
  return TORRENT_PROVIDER_CATALOG.find((p) => p.id === id);
}
