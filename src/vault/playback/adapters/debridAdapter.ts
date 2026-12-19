/**
 * Vault debrid/torrent provider: adult torrent search -> best torrent -> debrid direct stream URL.
 * Reuses the user's debrid tokens + torrent prefs from settings (read-only), the main app's torrent
 * ranking (torrentMatcher) and debrid resolvers. Memory only; never logs titles or results.
 */
import {
  DebridClientError,
  getDebridProviderMeta,
  resolveDebridMagnet,
  type DebridProviderId,
} from '@/utils/debrid';
import {
  addMagnet,
  getTorrentInfo,
  isRetriableTorrentError,
  pickBestVideoFile,
  pollUntilReady,
  RD_USER_MESSAGES,
  RealDebridError,
  selectFiles,
  unrestrictLink,
} from '@/utils/realDebridClient';
import { detectTorrentQuality, rankTorrentsForEpisode } from '@/utils/torrentMatcher';
import { buildAnimeSearchQueries } from '@/utils/torrent/queries';
import type { TorrentResult } from '@/utils/torrent/types';
import { searchSukebei, type VaultTorrentSearch } from './adultTorrentSearch';
import type { VaultProvider, VaultResolveRequest, VaultSource } from '../types';

const MAX_TITLES = 2;
const MAX_QUERIES = 4;
const MAX_ATTEMPTS = 3;

export interface VaultDebridSettings {
  debridProvider?: DebridProviderId;
  debridTokens?: Partial<Record<DebridProviderId, string>>;
  realDebridApiToken?: string;
  torrentPrefs?: {
    minSeeders?: number;
    qualityFilter?: any;
    excludeBatch?: boolean;
    preferSub?: boolean;
  };
}

export interface VaultDebridDeps {
  getSettings: () => VaultDebridSettings;
  search: VaultTorrentSearch;
  resolveMagnet: (provider: DebridProviderId, token: string, magnet: string, episode: number) => Promise<string>;
}

const ORDER: DebridProviderId[] = ['realdebrid', 'alldebrid', 'torbox', 'premiumize'];

/** Selected debrid service if it has a token, else the first one that does. */
export function pickDebrid(s: VaultDebridSettings): { id: DebridProviderId; token: string } | null {
  const tok = (id: DebridProviderId) =>
    (s.debridTokens?.[id] || (id === 'realdebrid' ? s.realDebridApiToken : '') || '').trim();
  const order = s.debridProvider ? [s.debridProvider, ...ORDER.filter((p) => p !== s.debridProvider)] : ORDER;
  for (const id of order) {
    const token = tok(id);
    if (token) return { id, token };
  }
  return null;
}

async function resolveRealDebrid(token: string, magnet: string, episode: number): Promise<string> {
  const { id } = await addMagnet(token, magnet);
  let info = await getTorrentInfo(token, id);
  if (info.status === 'waiting_files_selection') {
    const file = pickBestVideoFile(info.files, episode);
    if (!file) throw new RealDebridError(RD_USER_MESSAGES.noVideoFile);
    await selectFiles(token, id, String(file.id));
  }
  info = await pollUntilReady(token, id);
  const link = info.links?.[0];
  if (!link) throw new RealDebridError('Torrent ready but no download link available');
  const u = await unrestrictLink(token, link);
  const url = u.download || u.link;
  if (!url) throw new RealDebridError('Empty download URL');
  return url;
}

async function defaultResolveMagnet(provider: DebridProviderId, token: string, magnet: string, episode: number) {
  if (provider === 'realdebrid') return resolveRealDebrid(token, magnet, episode);
  return (await resolveDebridMagnet(provider, token, magnet, { episodeNumber: episode })).url;
}

function isRetriable(e: unknown): boolean {
  if (e instanceof DebridClientError) return e.retriable;
  if (e instanceof RealDebridError) return isRetriableTorrentError(e);
  return false;
}

function buildQueries(req: VaultResolveRequest): string[] {
  const dub = req.audio === 'dub';
  const single = req.format === 'MOVIE' || req.episodes === 1;
  const out: string[] = [];
  for (const t of req.titles.slice(0, MAX_TITLES)) {
    if (single) out.push(t.trim());
    else out.push(...buildAnimeSearchQueries(t, null, req.episode, { dub }).slice(0, 2));
  }
  return [...new Set(out.filter(Boolean))].slice(0, MAX_QUERIES);
}

export function createVaultDebridProvider(deps: VaultDebridDeps): VaultProvider {
  return {
    id: 'debrid',
    name: 'Debrid',
    async resolve(req, { signal }) {
      const settings = deps.getSettings();
      const debrid = pickDebrid(settings);
      if (!debrid || !req.titles.length) return { status: 'unsupported' };

      const queries = buildQueries(req);
      const found = new Map<string, TorrentResult>();
      let failures = 0;
      let lastErr: unknown;
      for (const q of queries) {
        if (signal?.aborted) throw new Error('aborted');
        try {
          for (const t of await deps.search(q, signal)) if (!found.has(t.hash)) found.set(t.hash, t);
        } catch (e) {
          failures++;
          lastErr = e;
        }
        if (found.size >= 5) break;
      }
      if (!found.size) {
        if (failures && failures === queries.length) throw lastErr instanceof Error ? lastErr : new Error('search failed');
        return { status: 'empty' };
      }

      const tp = settings.torrentPrefs ?? {};
      const base = {
        minSeeders: tp.minSeeders,
        qualityFilter: tp.qualityFilter,
        preferSub: req.audio === 'dub' ? false : tp.preferSub ?? true,
        penalizeRdBlocked: debrid.id === 'realdebrid',
        targetTitles: req.titles,
      };
      const all = [...found.values()];
      const single = req.format === 'MOVIE' || req.episodes === 1;
      let ranked = rankTorrentsForEpisode(all, req.episode, { ...base, excludeBatch: true });
      // Batches only when nothing else qualifies (debrid file picker selects the episode).
      if (!ranked.length && !single) ranked = rankTorrentsForEpisode(all, req.episode, { ...base, excludeBatch: false });
      if (!ranked.length) return { status: 'empty' };

      let lastError: unknown;
      for (const torrent of ranked.slice(0, MAX_ATTEMPTS)) {
        if (signal?.aborted) throw new Error('aborted');
        try {
          const url = await deps.resolveMagnet(debrid.id, debrid.token, torrent.magnet, req.episode);
          const quality = detectTorrentQuality(torrent.title);
          const name = getDebridProviderMeta(debrid.id).name;
          const source: VaultSource = {
            url,
            type: /\.m3u8(\?|$)/i.test(url) ? 'hls' : 'mp4',
            label: quality ? `${name} · ${quality}` : name,
            audio: req.audio ?? 'sub',
          };
          return { status: 'ok', sources: [source] };
        } catch (e) {
          if (!isRetriable(e)) throw e;
          lastError = e;
        }
      }
      throw lastError instanceof Error ? lastError : new Error('debrid resolve failed');
    },
  };
}

/** Production instance: settings read lazily from the store (read-only), Sukebei search, real debrid. */
export const vaultDebridProvider: VaultProvider = createVaultDebridProvider({
  getSettings: () => {
    // Lazy require keeps the store (and persistence) out of module-load / unit-test graphs.
    const store = require('@/state/store').default;
    return store.getState().settings as VaultDebridSettings;
  },
  search: searchSukebei,
  resolveMagnet: defaultResolveMagnet,
});
