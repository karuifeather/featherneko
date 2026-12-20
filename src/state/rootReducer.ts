import { combineReducers } from 'redux';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { persistReducer } from 'redux-persist';
import animeReducer from './animeSlice';
import userReducer from './userSlice';
import watchlistReducer from './watchlistSlice';
import continueWatchingReducer from './continueWatchingSlice';
import watchHistoryReducer from './watchHistorySlice';
import settingsReducer from './settingsSlice';
import episodeProgressReducer from './episodeProgressSlice';
import searchHistoryReducer from './searchHistorySlice';
import notificationsReducer from './notificationsSlice';
import tasteReducer from './tasteSlice';
import vaultReducer from './vaultSlice';
import syncReducer from './syncSlice';
import downloadsReducer from './downloadsSlice';
import customListsReducer from './customListsSlice';
import { normalizeAfterRestart } from '@/downloads/queue';
import type { DownloadsState } from '@/downloads/types';
import { APPLY_BACKUP, applyRestoreToState, type ApplyBackupAction } from '@/backup/applyAction';
import { vaultEncryptedStorage, VAULT_PERSIST_KEY } from '@/vault/secureStorage';

/**
 * Taste changes on nearly every swipe, so it gets its own throttled persist instead of
 * re-serializing the whole root blob. (Root config blacklists `taste`.) New keys added in later
 * schema versions keep their defaults on rehydrate (redux-persist autoMergeLevel1 is shallow).
 */
const tastePersistConfig = { key: 'taste', storage: AsyncStorage, throttle: 1000 };

/** Vault: own persist key + AES-GCM encrypted storage (key in secure-store). Blacklisted from root. */
const vaultPersistConfig = { key: VAULT_PERSIST_KEY, storage: vaultEncryptedStorage, throttle: 1000 };

/**
 * Downloads: own throttled persist (progress updates often; root blacklists `downloads`).
 * Transfers don't survive a restart, so in-flight records come back paused.
 */
const downloadsPersistConfig = {
  key: 'downloads',
  storage: AsyncStorage,
  throttle: 1000,
  migrate: (state: unknown) =>
    Promise.resolve(
      state
        ? ({ ...(state as object), ...normalizeAfterRestart(state as DownloadsState) } as never)
        : (state as never)
    ),
};

const combinedReducer = combineReducers({
  anime: animeReducer,
  user: userReducer,
  watchlist: watchlistReducer,
  continueWatching: continueWatchingReducer,
  watchHistory: watchHistoryReducer,
  settings: settingsReducer,
  episodeProgress: episodeProgressReducer,
  searchHistory: searchHistoryReducer,
  notifications: notificationsReducer,
  taste: persistReducer(tastePersistConfig, tasteReducer),
  vault: persistReducer(vaultPersistConfig, vaultReducer),
  sync: syncReducer,
  downloads: persistReducer(downloadsPersistConfig, downloadsReducer),
  // Persisted in the root blob; older blobs lack the key and rehydrate to the initial state.
  customLists: customListsReducer,
});

/** Handles `backup/apply` (restore from a backup file) by replacing the backed-up slices. */
const rootReducer: typeof combinedReducer = (state, action) => {
  const next = combinedReducer(state, action);
  if (action.type === APPLY_BACKUP) {
    return applyRestoreToState(
      next as unknown as Record<string, unknown>,
      (action as unknown as ApplyBackupAction).payload
    ) as unknown as typeof next;
  }
  return next;
};

export default rootReducer;
