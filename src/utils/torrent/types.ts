/**
 * Shared torrent indexer types (Torrentio-style multi-provider search).
 */

export type TorrentProviderId =
  | 'nyaa'
  | 'animetosho'
  | 'tokyotosho'
  | 'piratebay'
  | 'subsplease'
  | 'anidex'
  | 'limetorrents'
  | 'torrentgalaxy'
  | 'eztv'
  | 'kickass'
  | 'magnetdl'
  | 'rutracker';

export type TorrentQualityFilter = 'any' | '480p' | '720p' | '1080p' | '2160p';

export interface TorrentResult {
  title: string;
  magnet: string;
  hash: string;
  seeders: number;
  leechers: number;
  size: string;
  date: string;
  provider: TorrentProviderId;
}

export interface TorrentProviderMeta {
  id: TorrentProviderId;
  name: string;
  description: string;
  defaultEnabled: boolean;
  /** False when indexer is listed but not yet wired up. */
  implemented: boolean;
}

export interface TorrentSearchPrefs {
  enabledProviders: TorrentProviderId[];
  minSeeders?: number;
  preferSub?: boolean;
  qualityFilter?: TorrentQualityFilter;
  excludeBatch?: boolean;
  maxResults?: number;
  autoPickTorrent?: boolean;
  penalizeRdBlocked?: boolean;
}

export interface AnimeEpisodeSearchInput {
  titleRomaji?: string | null;
  titleEnglish?: string | null;
  episodeNum: number;
  dub?: boolean;
}
