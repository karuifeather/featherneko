/**
 * Client ids for account sync. Read from EXPO_PUBLIC_* env (inlined at build time; static access
 * only) or app.config.js `extra.anilistClientId` / `extra.malClientId`.
 */
import Constants from 'expo-constants';
import type { SyncProviderId } from './types';

const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : '');

export const ANILIST_CLIENT_ID = str(process.env.EXPO_PUBLIC_ANILIST_CLIENT_ID) || str(extra.anilistClientId);
export const MAL_OAUTH_CLIENT_ID = str(process.env.EXPO_PUBLIC_MAL_CLIENT_ID) || str(extra.malClientId);

export function clientIdFor(p: SyncProviderId): string {
  return p === 'anilist' ? ANILIST_CLIENT_ID : MAL_OAUTH_CLIENT_ID;
}

export const PROVIDER_LABEL: Record<SyncProviderId, string> = {
  anilist: 'AniList',
  mal: 'MyAnimeList',
};
