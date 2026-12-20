import type { RestoreSlices } from './merge';

export const APPLY_BACKUP = 'backup/apply';

export type ApplyBackupAction = {
  type: typeof APPLY_BACKUP;
  payload: RestoreSlices;
};

export const applyBackup = (payload: RestoreSlices): ApplyBackupAction => ({
  type: APPLY_BACKUP,
  payload,
});

type Slice = Record<string, unknown> | undefined;

/** Pure: fold restore slices into a root state (settings are shallow-merged, nested prefs too). */
export function applyRestoreToState<S extends Record<string, unknown>>(state: S, slices: RestoreSlices): S {
  const prev = (state.settings ?? {}) as Record<string, unknown>;
  const incoming = slices.settings;
  const settings: Record<string, unknown> = { ...prev, ...incoming };
  for (const k of ['playback', 'torrentPrefs', 'directPrefs']) {
    if (incoming[k] && typeof incoming[k] === 'object') {
      settings[k] = { ...((prev[k] as Slice) ?? {}), ...(incoming[k] as object) };
    }
  }
  return {
    ...state,
    watchlist: { ...((state.watchlist as Slice) ?? {}), ...slices.watchlist },
    watchHistory: { ...((state.watchHistory as Slice) ?? {}), ...slices.watchHistory },
    episodeProgress: { ...((state.episodeProgress as Slice) ?? {}), ...slices.episodeProgress },
    continueWatching: { ...((state.continueWatching as Slice) ?? {}), ...slices.continueWatching },
    notifications: { ...((state.notifications as Slice) ?? {}), ...slices.notifications },
    settings,
    // Only when the backup carried lists (older backups have none: keep the local ones).
    ...(slices.customLists
      ? { customLists: { ...((state.customLists as Slice) ?? {}), ...slices.customLists } }
      : {}),
  };
}
