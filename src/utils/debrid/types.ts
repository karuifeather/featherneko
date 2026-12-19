/** Shared types and catalog metadata for debrid streaming services. */

export type DebridProviderId = 'realdebrid' | 'alldebrid' | 'torbox' | 'premiumize';

export interface DebridProviderMeta {
  id: DebridProviderId;
  name: string;
  description: string;
  tokenUrl: string;
  tokenPlaceholder: string;
}

export const DEBRID_PROVIDER_CATALOG: DebridProviderMeta[] = [
  {
    id: 'realdebrid',
    name: 'Real-Debrid',
    description: 'High-speed cached torrent streaming via Real-Debrid API',
    tokenUrl: 'https://real-debrid.com/apitoken',
    tokenPlaceholder: 'Paste Real-Debrid API token',
  },
  {
    id: 'alldebrid',
    name: 'AllDebrid',
    description: 'Instant magnet & torrent unrestricting via AllDebrid v4',
    tokenUrl: 'https://alldebrid.com/apikeys',
    tokenPlaceholder: 'Paste AllDebrid API key',
  },
  {
    id: 'torbox',
    name: 'TorBox',
    description: 'Cloud torrent & cached debrid streaming via TorBox API',
    tokenUrl: 'https://torbox.app/settings',
    tokenPlaceholder: 'Paste TorBox API key',
  },
  {
    id: 'premiumize',
    name: 'Premiumize',
    description: 'Cached cloud transfers & direct streams via Premiumize.me',
    tokenUrl: 'https://www.premiumize.me/account',
    tokenPlaceholder: 'Paste Premiumize API key',
  },
];

export function getDebridProviderMeta(id: DebridProviderId): DebridProviderMeta {
  return DEBRID_PROVIDER_CATALOG.find((p) => p.id === id) ?? DEBRID_PROVIDER_CATALOG[0];
}

export interface DebridUserInfo {
  username: string;
  isPremium: boolean;
  email?: string;
}

export interface DebridResolvedStream {
  url: string;
  filename?: string;
}

export interface DebridErrorOptions {
  provider: DebridProviderId;
  status?: number;
  errorCode?: number;
  retriable?: boolean;
  isAuthError?: boolean;
  isBlocked?: boolean;
}

export class DebridClientError extends Error {
  readonly provider: DebridProviderId;
  readonly status?: number;
  readonly errorCode?: number;
  readonly retriable: boolean;
  readonly isAuthError: boolean;
  readonly isBlocked: boolean;

  constructor(message: string, opts: DebridErrorOptions) {
    super(message);
    this.name = 'DebridClientError';
    this.provider = opts.provider;
    this.status = opts.status;
    this.errorCode = opts.errorCode;
    this.retriable = opts.retriable ?? false;
    this.isAuthError = opts.isAuthError ?? false;
    this.isBlocked = opts.isBlocked ?? false;
  }
}
