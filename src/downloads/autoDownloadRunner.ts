/**
 * Side-effect half of "Auto-download next episode": called when the player completes an episode.
 * Reads the network type (expo-network) and the store, then defers to the pure decisions in
 * ./autoDownload. Only imported by the player host (keeps expo-network out of unit tests).
 */
import * as Network from 'expo-network';
import store from '@/state/store';
import {
  currentDownloadEngine,
  deleteDownload,
  enqueueDownload,
  isDownloadsSupported,
  type EnqueueAnime,
} from '@/downloads/downloadManager';
import {
  mergeAutoDownloadPrefs,
  pickWatchedAutoDownloads,
  shouldAutoDownload,
  type AutoDownloadState,
  type FinishedEpisode,
  type NextEpisodeInfo,
} from '@/downloads/autoDownload';

async function isOnWifi(): Promise<boolean | null> {
  try {
    const s = await Network.getNetworkStateAsync();
    if (s.isConnected === false) return false;
    if (s.type === Network.NetworkStateType.WIFI || s.type === Network.NetworkStateType.ETHERNET) return true;
    if (s.type === Network.NetworkStateType.UNKNOWN || s.type == null) return null;
    return false;
  } catch {
    return null;
  }
}

export interface AutoDownloadInput {
  anime: EnqueueAnime;
  finished: FinishedEpisode;
  next: (NextEpisodeInfo & { title?: string | null }) | null;
}

/** Best-effort: never throws, never alerts. */
export async function runAutoDownloadAfterCompletion(input: AutoDownloadInput): Promise<void> {
  if (!isDownloadsSupported()) return;
  try {
    const before = mergeAutoDownloadPrefs((store.getState() as AutoDownloadState).settings?.autoDownload);
    if (!before.enabled) return;

    if (before.deleteWatched) {
      const s = store.getState() as AutoDownloadState;
      for (const id of pickWatchedAutoDownloads(s.downloads?.items, s.watchHistory?.byAnime, input.finished)) {
        deleteDownload(id);
      }
    }

    // In-app P2P keeps a single active torrent: a download started now (completion fires before
    // the end) would cut the playing stream, and autoplay-next would then kill the download.
    if (currentDownloadEngine() === 'torrent') return;

    const isWifi = before.wifiOnly ? await isOnWifi() : null;
    // Re-read after the await: the user may have queued or changed something meanwhile.
    const pick = shouldAutoDownload(store.getState() as AutoDownloadState, input.finished, input.next, { isWifi });
    if (!pick) return;
    enqueueDownload({
      anime: input.anime,
      episodeNumber: pick.episodeNumber,
      episodeTitle: input.next?.title ?? undefined,
      auto: true,
    });
  } catch (e) {
    if (__DEV__) console.warn('[Downloads] auto-download failed', e);
  }
}
