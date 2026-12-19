/**
 * Metric semantics for Cache Insights. Defines what each derived metric means
 * to prevent double-counting and ensure credible reporting.
 *
 * DERIVATION RULES:
 *
 * readsServedWithoutNetwork:
 *   Count of cache reads that returned data without a synchronous network fetch.
 *   = memoryHits + persistentHits + entityHits + negativeHits
 *   Distinct from requestsAvoided: a read can be served from cache while a
 *   background revalidation still triggers a network request.
 *
 * networkRequestsAvoided (requestsAvoidedTotal):
 *   Count of network requests that were fully skipped (no fetch, not even in background).
 *   Components (no double-counting):
 *   - requestsAvoidedFresh: cache hit with status fresh/immutable, no revalidation
 *   - requestsAvoidedNegative: negative cache hit used to skip re-query
 *   - requestsAvoidedBySourceHealth: fetch skipped because source rate-limited
 *   - requestsDeduped: duplicate in-flight requests collapsed (N-1 avoided per coalesced group)
 *   - entityPageReconstructions: page built from entities, no network fetch
 *   - budgetDeferred: background request refused by the per-source budget
 *   - backgroundSkipped (rate_limited | circuit_open | unhealthy): revalidation not started
 *   - refetchThrottled: refetch suppressed by the refetch guard
 *   NOT included (reported separately so nothing is counted twice):
 *   - stale reads with background revalidation (network still happens)
 *   - conditional 304s (conditionalNotModified): a request WAS made, only the body was saved.
 *     not_modified_ttl_refreshed is the cache-side mirror of the same event and is never counted.
 *   - circuitShortCircuited: wrapper fast-fail, overlaps requestsAvoidedBySourceHealth
 *   - background_revalidate_skipped_inflight: already counted as a coalesced request
 *   - ttl_backoff_extended: reduces FUTURE requests, not one avoided now
 *
 * networkRequestsMade (Phase 0 baseline):
 *   Real requests dispatched by runSourceRequest, per source (and per host when supplied).
 *   avoidedShare = avoided / (avoided + made).
 *
 * Windows: session = since launch; lifetime = persisted all-time (already includes this run,
 *   never add session to it); baseline = lifetime minus counters captured at resetBaseline().
 *
 * bytesSaved (304s): exact when the caller supplies `bytes`, otherwise
 *   ESTIMATED_BYTES_PER_304 per unknown 304 (flagged as an estimate).
 *
 * estimatedSavedMs:
 *   Conservative estimate of load time saved by serving from cache instead of network.
 *   Method: when we have actual network fetch timings, use average; otherwise use
 *   fixed baseline (100ms). Cap per-request estimate at 500ms to avoid inflation.
 *   Formula: min(avgNetworkMs, 500) * requestsAvoidedTotal
 *   Never negative. Clearly labeled "estimated" in UI.
 */

export const CONSERVATIVE_MS_PER_AVOIDED = 100;
export const MAX_MS_PER_AVOIDED = 500;

/** Smallest probed Kitsu/AniSkip body avoided by a 304 (docs/cache-efficiency-plan.md section 7). */
export const ESTIMATED_BYTES_PER_304 = 7500;
