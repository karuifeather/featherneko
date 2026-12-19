# Cache efficiency plan

Goal: be as light as possible on AniList, Kitsu, Jikan, MAL, AniSkip and the stream providers. Every request must be justified by "the data is stale or missing", never by "a screen mounted".

Status: IMPLEMENTED on branch `cache-efficiency-plan` (phases 0 to 4, see section 10). Written after an audit of `src/cache/` and every network call site. The post-change measurements are in section 11.

## 1. What the audit found (corrected)

Confirmed bugs, in priority order:

1. **Nothing ever refreshes (no SWR in practice).** The `cache/index.ts` facade `get()` returns data for fresh, stale and expired entries alike and drops `status`/`shouldRevalidate`. Home, forum list, forum topic, recommendations, characters, reviews, genre page 1, episode pages and details all return early on any hit. Soft TTLs are decorative. Expired entries are served until eviction, which runs once per app launch. Consequence: the forum topic (soft 30 min, hard 7 d) never shows new comments; the home feed is stale until pull-to-refresh; an airing anime's score/status/next-airing is never refreshed once details has `hasFullMeta`.
2. **`immutable` beats the TTLs.** `setToResponseCache` copies `policy.immutable` from the base policy and `evaluateCacheStatus` checks it before any TTL. The airing and frontier TTLs on `KITSU_EPISODES_PAGE`, `KITSU_EPISODE_PAGE` and `ANILIST_CHARACTERS` are dead config; the newest episode page of an airing series is cached forever.
3. **LRU tracks writes, not reads.** `lastAccessedAt` is bumped on the in-memory copy only and never reaches the persisted index, so eviction drops least-recently-written entries, which can include hot data.
4. **Index race and write amplification.** Every `set` does read-index, edit, rewrite-index (up to 2,000 entries of JSON). `Promise.all` writers lose updates; entries missing from the index are never counted or evicted. Home runs about 250 sequential `setAnimeMedia` calls, each rewriting the index.
5. **Eviction gaps.** `RESPONSE_CACHE_NAMESPACES` lists `ANILIST_MEDIA_VOLATILE` (typo; real name is `ANIME_MEDIA_VOLATILE`) and omits `ANIME_MEDIA_STABLE`, `ANILIST_GENRE_PAGE`, `ID_MAPPING`. Those grow without bound.
6. **Uncached endpoints:** infinite-scroll lists (popular/top/trending/season/upcoming), calendar, search results, home discovery recs, review body, and three raw axios calls in `player-host.tsx` (resume-from-params AniList + Kitsu episode, next-episode Kitsu lookup). Several bypass source health.
7. **Memory-only mapping data.** Provider show identity (6 h), AniZip mapping (24 h) and the Kitsu id resolver mem map are lost on restart even though they are stable. Misses are not negative-cached (Kitsu resolver makes 2 to 3 requests per attempt on unmappable shows).
8. **No per-source request budget.** `source/sourceBudget.ts` is a re-export stub. Only Nyaa is limited (Bottleneck).

Corrections and lower-priority notes:

- `fetchWithStaleFallback` always calls the fetcher unless the source is rate-limited. This is a latent trap, not a live refetch-every-mount bug: today's callers return early before reaching it, so it only bites genre pages 2+ (append) and cache-miss paths. It is removed by the migration below, not a priority on its own.
- `axios-cache-interceptor` is a dependency but unused. Decision: remove it; do not add a second cache layer.
- Declared-but-unused policies: `HOME_FEED`, `KITSU_EPISODE_PAGE`, `EPISODE_ENTITY`, `STREAM_PLAYBACK`, `SLUG_RESOLUTION`, `STREAMING_PICK_PREFERENCE`, `STREAMING_SERIES`. Delete or wire each one.
- Persisting signed direct stream URLs across restarts saves little (they expire in hours; `lastWorkingStream` already persists proven ones). Do not invest there.
- Unverified, must be checked before relying on them: whether Kitsu, Jikan and MAL send `ETag`/`Last-Modified` and honour `If-None-Match`; each provider's current published rate limits.

## 2. Principles

- One read path. UI never reads the cache without learning the status; UI never fetches without going through the cache.
- Serve stale, refresh in the background, and push the fresh result to the screen.
- Fetch only when stale. A mount within the soft TTL makes zero requests.
- Prefer removing a request over caching it (merge queries, derive from data already held).
- Immutable means "a finished series' data", decided by context, not by namespace.
- No speculative prefetch. No work for screens the user has not opened.
- Per-source budget so a burst can never hammer one provider.

## 3. Phases

Each phase is accepted only if the baseline flow's request count (Phase 0) does not rise and drops where stated.

### Phase 0: baseline and harness

- Use the existing metrics (`network_fetch_started`, `request_avoided_fresh`, per-source success/failure counts, `request_deduped`). Add a per-host counter at the axios/fetch wrapper level so uncached raw calls are counted too.
- Define one fixed flow: cold start, home, details, each tab (Details/Episodes/Characters/Recommendations/Reviews), open an episode, watch screen drawer tabs (comments, discussion, more), back, close, reopen within soft TTL, reopen after soft TTL.
- Record requests per host for that flow. This is the number every later phase must beat. Store it in this doc.
- Add a jest harness with mocked axios that counts calls. Required tests: second mount within soft TTL = 0 requests; stale entry = 1 background request and the subscriber receives the fresh value; two concurrent mounts = 1 request; hard-expired = 1 blocking request.

### Phase 1: core fixes (no caller changes yet)

- **`cachedQuery(ns, key, fetcher, ctx)`**: fresh -> return; stale -> return and revalidate in background; expired/miss -> blocking fetch; fetch error -> serve stale if allowed. Built on `getOrFetch` + coalescer.
- **`useCachedQuery` hook plus subscribe/notify** per `ns:key`, fired from `set`/`revalidate`, so a background refresh updates the screen that is showing the stale copy. Without this, SWR only means "fresh on next mount".
- **Context-driven immutability**: `immutable` is computed from context (finished series, stable segment) at write time and removed from the base policies that need airing TTLs.
- **In-memory index, write-behind**: keep the index in memory, update `lastAccessedAt`/`accessCount` there on reads, flush serialized and debounced (and on AppState background). This fixes the race, the write amplification and the LRU-by-write problem together. Add an orphan sweep (stored entries not in the index).
- **Eviction fixes**: correct the namespace set (fix the `ANIME_MEDIA_VOLATILE` typo, add `ANIME_MEDIA_STABLE`, `ANILIST_GENRE_PAGE`, `ID_MAPPING`), run eviction on AppState background as well as at launch, and give `ANIME_MEDIA_STABLE` a very long hard TTL instead of infinite.
- Delete or wire each unused policy; remove `axios-cache-interceptor`.

### Phase 2: migrate callers, worst first

Replace the `get`/`set`/`fetchWithStaleFallback` boilerplate with `useCachedQuery` in this order: forum topic and forum list (largest traffic, worst staleness), home feed (also batch the per-media entity writes into one flush), details volatile segment, episode pages, characters, recommendations, reviews, genre pages (including page 2+). Then route the uncached endpoints through the same path with their own namespaces: infinite-scroll lists, calendar, search results (short TTL, memory), discovery recs, review body, and the three `player-host.tsx` calls.

### Phase 3: per-source budget and fewer requests

- **Token bucket per source** inside `fetchWithSourceHealth` (Bottleneck is already installed). Use configurable, conservative defaults per source in one config object; confirm each provider's current published limits before setting numbers. Honour `Retry-After` (already parsed) and keep the existing rate-limited back-off.
- **Merge queries.** The details query currently fetches only `pageInfo.total` for reviews and recommendations. Evaluate adding recommendation nodes (and a character slice) to that one query so the Recommendations tab costs no extra request; measure payload vs saved round trip and keep it only if net-positive. Likewise `player-host` next-episode lookup should read the cached Kitsu episode page / entity store instead of a one-episode request.
- **Frontier idea for forum topics.** A full page of posts at a given offset almost never changes: cache non-last pages as long-lived and give only the last page a short TTL (active threads minutes, old threads hours). This removes more MAL traffic than tuning one TTL.
- **Conditional requests.** After verifying headers, store `ETag`/`Last-Modified` in entry meta and revalidate with `If-None-Match`; a 304 refreshes soft TTL without a body.
- **Overlay `AppState` + network state gating**: no fetching while offline or backgrounded; on foreground refocus, refresh only stale entries of the visible screen.

### Phase 4: persist mappings and negatives

- Persist provider show-identity/slug and AniZip mappings for 30 days or more (soft) via the response cache, replacing the memory-only `getDirectCache` TTLs.
- Negative-cache Kitsu mapping misses (7 d) and slug misses (24 h to 7 d); persist the resolved Kitsu id.
- Keep stream URL caching as is (short memory TTL plus `lastWorkingStream`).

## 4. Proposed TTLs (soft / hard), to be tuned against Phase 0 numbers

| Data | Soft | Hard |
|---|---|---|
| Home feed, list feeds | 30 to 60 min | 24 h |
| Genre pages | 1 h | 24 h |
| Calendar | 15 min | 24 h |
| Search results | 10 min (memory) | n/a |
| Details volatile segment (airing) | 6 h | 7 d |
| Details volatile segment (finished) | 7 d | 30 d |
| Details stable segment | 90 d | 1 y |
| Characters (airing / finished) | 14 d / 90 d | 90 d / 1 y |
| Recommendations (airing / finished) | 7 d / 30 d | 6 mo |
| Reviews list / review body | 7 d / 90 d | 90 d / 1 y |
| Forum topic, non-last page | 7 d | 30 d |
| Forum topic, last page (active / old) | 5 min / 6 h | 7 d |
| Forum list | 15 min | 2 d |
| Episode-to-topic map | 7 d | 30 d |
| Kitsu episode page (finished) | immutable | 1 y |
| Kitsu episode page (airing, frontier) | 6 h | 30 d |
| Provider slug / show match | 30 d | 90 d |
| Resolved stream URL | 5 to 20 min (memory) | n/a |
| Negatives: Kitsu miss / slug miss / stream miss | 7 d / 24 h / 15 min | n/a |

## 5. Risks

- Context-driven immutability must ship in the same change as SWR, otherwise airing episode pages stay stale forever.
- The write-behind index can lose a few seconds of access-time updates on a crash; acceptable.
- Longer TTLs raise the cost of a bad entry. Mitigation: keep the manual "clear cache" and per-entry refresh, and validate payload shape before caching (no empty or error payloads).
- Notify/subscribe must not cause re-render storms; notify only when data changed (compare a cheap hash).

## 6. Definition of done

- Baseline flow request count recorded and every phase shows a drop or no change.
- Zero requests on a re-mount within soft TTL; exactly one on stale; one on concurrent mounts.
- No direct `axios`/`fetch` to AniList, Kitsu, Jikan or MAL outside the central wrapper (lint rule or grep check in CI).
- Per-source budgets configured and visible on the cache-insights screen.

## 7. Provider probe results (conditional requests and limits)

Observed with one request per endpoint on 2026-12-18, no credentials. Jikan is from its published docs only.

| Provider | Validator | Conditional request | Notes |
|---|---|---|---|
| Kitsu (episodes, mappings) | weak `ETag` | **304, empty body** (vs 24 KB / 7.5 KB) | `cache-control: max-age=0, must-revalidate` |
| AniSkip | `ETag` | **304** | `max-age=300` (treat as a floor, not our TTL); `x-ratelimit-limit: 120`, reset 60 |
| AniList (POST GraphQL) | none | n/a | `no-cache, private`; `x-ratelimit-limit: 30` seen on a single call, `x-ratelimit-remaining` present |
| MAL web episode page | none | n/a | `cache-control: no-cache` |
| MAL API | not tested (needs a client key) | expected none | `no-store` seen on the 403 |
| Jikan | **per docs, not observed**: `ETag` (MD5), `Expires`, `Last-Modified` | docs: `If-None-Match` returns 304 | docs: server caches all responses for 24 h; limits 3/s and 60/min; may also be limited by MAL itself |

Jikan live test: the API host was unreachable from the test machine (IPv6 has no route; IPv4 TCP connection timed out at 30 to 45 s on four attempts, while `docs.api.jikan.moe` answered 200). Not tested live; re-run `curl -I` plus an `If-None-Match` retry from a network that reaches it before relying on the docs.

Consequences:
- Implement `ETag`/`If-None-Match` revalidation for **Kitsu, Jikan and AniSkip**. Store the validator in entry meta; a 304 resets the soft TTL and skips the body.
- **Jikan serves data cached for up to 24 h server-side.** Our 15 min soft TTL on `JIKAN_FORUM_LIST` can never return newer data than the server holds. Use the response `Expires` as the floor for the soft TTL of every Jikan namespace.
- Read limits from headers at runtime where sent (`x-ratelimit-*`), and keep conservative configurable defaults elsewhere (Jikan 3/s and 60/min per its docs).
- Do not expect conditional requests to help AniList or MAL; those need the data-driven mechanisms below.

## 8. Down-provider handling (found while testing)

Jikan being unreachable exposed these gaps:

- `fetchForumPageFromApi` (`src/components/forum.tsx:54`) is raw `axios.get` with **no timeout**, so a dead Jikan can stall the forum list until the OS gives up before the MAL fallback runs. (`episodeForumTopic.ts` does set a 6 s timeout; the forum list does not.)
- It bypasses `fetchWithSourceHealth`, so a Jikan failure never calls `markFailure` and health never learns it is down. Only a 429 is reported, by hand.
- `degraded` health never short-circuits anything: `getOrFetch` and `fetchWithStaleFallback` skip only on `rate_limited`. Health is memory-only with a 60 s window.

Fix: a **circuit breaker** in the source layer. After about 2 timeouts or connection errors, open the circuit for that source with a backoff that doubles each time (for example 1 min, 2, 4 ... capped at 30 min). While open, go straight to the fallback (Jikan -> MAL) or to stale data without waiting out a timeout. A half-open probe after the window decides whether to close it. Persist the open state briefly so a restart does not re-pay the timeouts. Every call must go through the central wrapper with a default timeout (8 s, configurable per source).

## 9. Smart caching for sources with no validators

Where a source gives no `ETag` (AniList, MAL, scraped providers) we derive the next refresh from the data itself. `cacheService.set` already accepts `overrides: Partial<CacheEntryMeta>`, so a per-namespace `expiryFrom(data, ctx)` can set `softExpiresAt` with little new plumbing.

1. **Data-driven expiry.**
   - AniList volatile segment: refresh just after `nextAiringEpisode.airingAt` (plus a short grace for AniList lag), not on a fixed interval. `NOT_YET_RELEASED`: refresh near `startDate`. `FINISHED`: long TTL.
   - Calendar: refresh after its next `airingAt` passes.
   - Kitsu frontier episode page: valid until the series' next `airingAt`; a new aired episode cannot exist before it. Combine with `ETag` revalidation after.
2. **Change-rate backoff (synthetic validator).** Store a payload hash and an `unchangedCount` in meta. On revalidation, an identical hash doubles the soft TTL up to a cap, and skips the disk write and subscriber notify; a changed hash resets to the base TTL. Honest scope: this does not save the request that found it unchanged (a 304 would not either, it saves the body). It reduces *future* requests. Apply to forum topic last pages, forum lists, home lists and recommendations.
3. **Activity-based forum TTL.** Derive from the age of the newest post's `created_at`: roughly `clamp(age / 10, 5 min, 24 h)`. Episode discussion threads are busy for about 48 h after airing, then quiet; use the episode's airing time as the signal. Non-last pages of a topic are effectively immutable (long TTL).
4. **Batched AniList revalidation.** Collect stale volatile ids over a short window and refresh them with one `Page(idMal_in: [...])` query requesting only volatile fields (status, nextAiringEpisode, score, episodes), instead of N full-media queries. With AniList limits as low as observed, this is probably the largest AniList saving. Foreground screen requests keep priority over background batches.
5. **Runtime budget from headers.** Feed `x-ratelimit-remaining`/reset into the per-source bucket. When remaining is low, defer background revalidation and keep foreground requests; on 429 shrink concurrency (multiplicative decrease) and recover slowly (additive increase).
6. **Demand-driven gaps (bug found).** `getEpisodeForumTopicId` refetches a whole 100-episode MAL page every time the cached map lacks the requested episode. If the airing data says the episode has not aired (or aired under a few hours ago, before MAL creates the topic), skip the fetch; otherwise negative-cache `(malId, episode)` with backoff (1 h, 6 h, 24 h).
7. **Optimistic reuse, invalidate on failure** for provider slugs and mappings: reuse for 30 d or more and re-resolve once when a use fails, instead of re-verifying on a timer.
8. **Provider hunt discipline.** Order providers by observed success rate and stop at the first success; do not fan out to all providers. (To verify with Phase 0 counters whether the current code fans out.)
9. **Jitter** on TTLs (about plus or minus 10 percent) so entries written together do not all revalidate together.
10. **Refresh guards.** Pull-to-refresh on fresh data revalidates conditionally (or via a cheap probe) and is rate-limited per key (for example at most once per 60 s). A cheap "did it change" probe, such as an AniList `updatedAt` field, is only to be used if verified to exist and to be cheaper than the full query.

## 10. Implementation notes and deviations

Built: `cachedQuery` / `useCachedQuery` / `subscribe` (src/cache/query), context-driven immutability, in-memory write-behind index with orphan sweep and AppState flush, central wrapper (timeouts, circuit breaker with persisted open state, per-source budget from `x-ratelimit-*`, ambient background priority), `fetchConditional` (ETag/If-None-Match for Kitsu, Jikan, AniSkip, with the Jikan `Expires` hint kept on 304), batched AniList volatile refresh, data-driven expiry (details, calendar, Kitsu frontier page, forum topic last page, alert sync), persisted provider/AniZip/Kitsu mappings with escalating negatives, stats wiring (per-source request counts and host, avoided vs made, Sources / Namespaces / Evictions cards, clear actions, Reset source health) and an explicit `initCache()` at app start.

Deviations from the plan:
- Custom scheduler in `source/sourceBudget.ts` instead of Bottleneck (direct header adaptation, no idle timers).
- Recommendation nodes (about 6 KB) are merged into the single details query and seed `ANILIST_RECOMMENDATIONS`; characters stay a separate cached query.
- The direct provider race changed from all-parallel to health-ranked and sequential, with a 6 s hedge before the next provider starts (lighter on servers; the first stream is slower when the top-ranked provider is dead).
- The old home 429/5xx retry loop was removed (the wrapper's budget and circuit breaker replace it). Late search responses are ignored, not aborted.
- `axios-cache-interceptor` is still listed in package.json (unused); remove it with the next dependency change.
- Android AsyncStorage defaults to a 6 MB quota; `plugins/withAsyncStorageSize.js` raises it to 100 MB at the next native build.
- Cache size in bytes is not shown (the index does not store sizes); entry counts are.

## 11. Post-change measurements (web smoke run, 2026-12-17)

Flow: Home -> details (released title, all five tabs) -> Home -> same details again -> Settings/Cache insights; then a cold reload and Home within soft TTL. Counted from Playwright network logs, hosts only (static assets and images excluded). There is no pre-change run to compare with; do not read these as a before/after.

| Host | Pass 1 | Pass 2 | Cold reload, Home within soft TTL |
|---|---|---|---|
| graphql.anilist.co | 8 | 0 | 0 |
| kitsu.io | 2 | 0 | 0 |
| api.jikan.moe / myanimelist.net / aniskip | 0 | 0 | 0 |

Cache insights after the run: hit rate 88%, 9 requests made and 4 avoided, Sources cards populated for AniList (7) and Kitsu (2). Not exercised: the forum/comments path (Jikan is unreachable from the test machine), AniSkip, 304 revalidation (0 saved) and the stale-while-revalidate path (all data was inside its soft TTL). Verified only by unit tests, not in a browser.

Unrelated issues seen in the run: nativewind "Cannot manually set color scheme" error overlay, and a React DOM "button inside button" warning on Home cards.
