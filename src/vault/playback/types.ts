/**
 * Provider-agnostic vault playback contracts. Pure TS (no React Native imports) so the resolver is
 * unit-testable. A provider is anything that can turn {title(s), episode} into playable sources:
 * direct extractors, debrid/torrent pipelines, or future ones.
 */

export type VaultAudio = 'sub' | 'dub';
export type VaultStreamType = 'hls' | 'mp4' | 'dash';

export interface VaultResolveRequest {
  anilistId: number;
  /** Ordered, de-duplicated candidate titles (english, romaji, native, synonyms). Never logged. */
  titles: string[];
  malId?: number | null;
  episode: number;
  audio?: VaultAudio;
  /** Optional hints some providers use for disambiguation. */
  episodes?: number | null;
  seasonYear?: number | null;
  format?: string | null;
}

export interface VaultSource {
  url: string;
  type: VaultStreamType;
  /** Server / quality label shown in the player quality list (no title). */
  label: string;
  audio: VaultAudio;
  headers?: Record<string, string>;
}

export interface VaultSubtitle {
  url: string;
  label: string;
  srclang: string;
  format?: string;
  default?: boolean;
  headers?: Record<string, string>;
}

export type VaultProviderOutcome =
  | { status: 'ok'; sources: VaultSource[]; subtitles?: VaultSubtitle[] }
  /** Provider works but has nothing for this title/episode. */
  | { status: 'empty' }
  /** Provider cannot serve this catalogue (e.g. no adult support). Never trips the breaker. */
  | { status: 'unsupported' };

export interface VaultProviderCallOptions {
  signal?: AbortSignal;
}

export interface VaultProvider {
  /** Stable id used in prefs / breaker. */
  readonly id: string;
  /** Neutral display name for the provider picker. */
  readonly name: string;
  /**
   * 'all' (default): called once with every candidate title.
   * 'per-title': resolver calls it once per title (req.titles = [title]) until one yields sources.
   */
  readonly titleMode?: 'all' | 'per-title';
  /** Throw on failure (counted against the circuit breaker); return 'empty'/'unsupported' otherwise. */
  resolve(req: VaultResolveRequest, opts: VaultProviderCallOptions): Promise<VaultProviderOutcome>;
}

export type AttemptStatus = 'ok' | 'empty' | 'unsupported' | 'error' | 'timeout' | 'skipped-open' | 'aborted';

export interface VaultAttempt {
  providerId: string;
  status: AttemptStatus;
  ms: number;
}

export interface VaultResolveResult {
  providerId: string;
  providerName: string;
  sources: VaultSource[];
  subtitles: VaultSubtitle[];
  attempts: VaultAttempt[];
}

export class VaultNoSourceError extends Error {
  readonly attempts: VaultAttempt[];
  constructor(attempts: VaultAttempt[], message = 'No source found') {
    super(message);
    this.name = 'VaultNoSourceError';
    this.attempts = attempts;
  }
}
