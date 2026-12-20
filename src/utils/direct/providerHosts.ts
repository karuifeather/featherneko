/**
 * Primary host of each direct provider (its site / API base, `www.` stripped as directSourceForUrl
 * does). Used to join a provider with its `provider:<host>` circuit-breaker state for the UI.
 * Keep in sync with the BASE constants in ./providers/*.ts.
 */
import type { DirectProviderId } from './types';
import type { NetSource } from '@/cache/source/sourceConfig';
import { getDirectProviderMeta } from './providers';

export const DIRECT_PROVIDER_HOSTS: Record<DirectProviderId, string> = {
  anineko: 'anineko.to',
  anizone: 'anizone.to',
  anikoto: 'anikototv.to',
  reanime: 'reanime.to',
  aniwaves: 'aniwaves.ru',
  kaa: 'kaa.lt',
  anibd: 'epeng.animeapps.top',
  animegg: 'animegg.org',
  mkissa: 'api.mkissa.net',
  animeonsen: 'animeonsen.xyz',
};

export function directProviderName(id: DirectProviderId): string {
  return getDirectProviderMeta(id)?.name ?? id;
}

/** The runner source for a provider's main host. */
export function directProviderSource(id: DirectProviderId): NetSource | null {
  const host = DIRECT_PROVIDER_HOSTS[id];
  return host ? `provider:${host}` : null;
}

/** Provider display name for a `provider:<host>` source host, if it is a known provider's main host. */
export function directProviderNameForHost(host: string): string | null {
  for (const [id, h] of Object.entries(DIRECT_PROVIDER_HOSTS) as [DirectProviderId, string][]) {
    if (h === host) return directProviderName(id);
  }
  return null;
}
