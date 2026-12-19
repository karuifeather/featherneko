/**
 * Vault provider registry. ADD A PROVIDER = one file implementing VaultProvider + one line below.
 * (Direct extractors: `adaptDirectProvider('<id>', { adult: true })`. Debrid / torrent / future
 * sources: write a VaultProvider that returns VaultSource[] and list it here.)
 */
import { vaultDebridProvider } from './adapters/debridAdapter';
import { vaultHStreamProvider } from './adapters/hstreamAdapter';
import { vaultOppaiProvider } from './adapters/oppaiAdapter';
import { vaultWatchHentaiProvider } from './adapters/watchhentaiAdapter';
import { adaptDirectProvider } from './directAdapter';
import type { VaultProvider } from './types';

export const VAULT_PROVIDERS: VaultProvider[] = [
  vaultWatchHentaiProvider, // direct MP4 (1080p/720p), no token needed
  vaultHStreamProvider, // direct MP4 + Android DASH + soft English VTT, multi-CDN
  vaultOppaiProvider, // HLS (1080p/720p) + Android DASH + layout-1 fallback
  // Main-app catalogues as fallbacks: AniList marks some broadcast TV series isAdult:true (e.g.
  // ecchi like Redo of Healer), so they land in the vault but are never on the hentai-only sites.
  adaptDirectProvider('anizone', { adult: true }), // HLS + soft VTT; lists "unsafe" TV series
  adaptDirectProvider('animegg', { adult: true }), // MP4/HLS; carries censored + uncensored cuts
  adaptDirectProvider('mkissa', { adult: true }), // honours allowAdult in its show search
  vaultDebridProvider, // after direct providers: needs the user's debrid token, else 'unsupported'
];

export function getVaultProviders(): VaultProvider[] {
  return VAULT_PROVIDERS;
}
