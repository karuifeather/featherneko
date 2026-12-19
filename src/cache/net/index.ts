/**
 * Public API of the network layer (timeouts, circuit breaker, budget, conditional requests).
 */

export {
  fetchWithSourceHealth,
  postJsonWithSourceHealth,
  fetchJsonWithSourceHealth,
  fetchWithStaleFallback,
} from '../fetchWithSourceHealth';
export type { SourceRequestConfig, SourceHealthFetchOptions, FetchJsonResult } from '../fetchWithSourceHealth';
export {
  fetchConditional,
  fetched,
  notModified,
  isFetcherResult,
  validatorFromHeaders,
  parseExpiresHeader,
} from './conditional';
export type { FetcherResult, FetchedResult, NotModifiedResult, FetchHints, Validator } from './conditional';
export { isFetchedResult, isNotModifiedResult } from './conditional';
export { runSourceRequest } from './sourceRequest';
export type { RequestPriority, SourceRequestOptions } from './sourceRequest';
export {
  SourceUnavailableError,
  HttpStatusError,
  isSourceUnavailableError,
  classifyNetError,
  parseRetryAfterMs,
  parseRateLimitHeaders,
} from './netErrors';
export {
  isSourceAvailable,
  getSourceSnapshot,
  getSourceHealth,
  getCircuitState,
  hydrateSourceHealth,
} from '../source/sourceHealth';
export type { SourceSnapshot, CircuitState, NetSourceHealth } from '../source/sourceHealth';
export { shouldDeferBackground, getBudgetSnapshot } from '../source/sourceBudget';
export type { SourceBudgetSnapshot } from '../source/sourceBudget';
export { SOURCE_NET_CONFIG, CIRCUIT_CONFIG, getSourceNetConfig } from '../source/sourceConfig';
export type { NetSource, SourceNetConfig } from '../source/sourceConfig';
