# Cache audit, December 2026

Goal stated by the owner: every network call goes through the cache layer first, and content the user has already opened (reviews, discussions, comments, characters, series metadata, images) is not fetched again when they come back a few days later.

Scope: `src/cache/` (engine, policies, persistence, eviction) and every network call site in `src/` and `app/`. Builds on `docs/cache-efficiency-plan.md` (the SWR layer it describes is merged and works). Fixes are on branch `worktree-cache-audit` (based on local `main`).

## 1. Verdict

The engine itself is sound. `cachedQuery` / `useCachedQuery` handle each state correctly:

- fresh: zero requests;
- stale: served at once while a background refresh runs;
- missing or past hard expiry: a blocking fetch, with concurrent requests coalesced;
- writes: batched and debounced.

Every AniList, Kitsu, MAL, Jikan and AniSkip call goes through the central wrapper (timeouts, circuit breaker, per-source budget). The problems were in four places:

1. **A cache-wipe bug (P0, fixed).** If the index could not be read at launch, every cached body was deleted.
2. **TTLs shorter than the product rule (fixed).**
   - Discussions refetched after 15 minutes.
   - Topic last pages refetched after at most 24 hours.
   - Browse feeds were deleted after 24 hours, so a revisit showed a spinner.
3. **Small leaks outside the layer (fixed):**
   - an uncached ImgBB page scrape on every render of a review or comment;
   - AniSkip's private, never-evicted storage keys.
4. **Images are not managed by the app at all (not fixed: needs a native dependency, see section 5).**

## 2. Freshness rules (second revision)

The app is reading material to browse while watching, not a live feed. Rule: content a user has opened is not refetched for days. A stale copy is always shown at once, and the refresh happens in the background. Only airing data follows the clock: next-episode time, the newest episode page, the airing calendar and alert reminders refresh just after an episode airs, so new episodes appear.

Soft TTL: how long a copy counts as fresh (no request at all). Hard TTL: how long it is kept on the device (after that it is deleted and the next visit waits on the network). Soft TTLs get +-10% jitter. `revisitAfterDays.test.ts` checks the key rows with the jitter pinned to its worst case (0.9x).

| Content | Namespace | Soft / hard |
|---|---|---|
| Comments (newest page of a thread) | `MAL_FORUM_TOPIC` | clamp(newest post age / 10, 6 h, 7 d) / 60 d |
| Older pages of a thread | `MAL_FORUM_TOPIC_PAGE` | 30 d / 90 d |
| Discussion list | `MAL_FORUM_LIST`, `JIKAN_FORUM_LIST` | 7 d (backoff on unchanged content, up to the hard TTL) / 60 d |
| Episode to thread map | `EPISODE_TOPIC_MAP` | 7 d / 30 d |
| Reviews list | `ANILIST_REVIEWS` | 14 d (backoff) / 180 d |
| Review body | `ANILIST_REVIEW_BODY` | 90 d / 365 d |
| Characters, character page | `ANILIST_CHARACTERS` | 14 d airing, 90 d finished / 90 d, 365 d |
| Recommendations, relations | `ANILIST_RECOMMENDATIONS` | 14 d airing, 30 d finished / 180 d |
| Series info, stable part (title, synopsis, genres...) | `ANIME_MEDIA_STABLE` | immutable / 365 d |
| Series info, volatile part (score, status, next episode) | `ANIME_MEDIA_VOLATILE` | airing: until just after the next episode; finished 30 d / 180 d; other 7 d / 30 d |
| Episode list | `KITSU_EPISODES_PAGE` | finished: immutable 1 y; airing: newest page until the next episode (ETag), older pages 30 d |
| Home feed | `ANILIST_FEED` | 24 h (backoff) / 30 d |
| Popular/top/season lists, genre pages | `ANILIST_LIST_PAGE`, `ANILIST_GENRE_PAGE` | 3 d (backoff) / 30 d |
| Discover pools | `DISCOVER_POOL_PAGE`, `DISCOVER_SEED_RECS` | 3 d / 30 d; 7 d / 60 d |
| Trending suggestions (search tab) | `ANILIST_TRENDING_SUGGEST` | 24 h / 30 d |
| Search results | `ANILIST_SEARCH` | 1 h, memory only |
| Airing calendar | `ANILIST_CALENDAR` | until the next airing / 24 h |
| Alert sync (watchlist airing times) | `ANILIST_AIRING_ALERTS` | 30 min to 3 h, from air times |
| Skip intro times | `ANISKIP_SEGMENTS` | 7 d found, 1 d none / 180 d |
| ImgBB links in posts | `RESOLVED_IMAGE_URL` | 1 y |
| Mappings (Kitsu id, provider show) | `KITSU_ID_MAP`, `PROVIDER_SHOW_MAP` | 90 d, 30 d, reused until a playback fails |
| Images | expo-image disk cache | see 5.1 |

Capacity: 8,000 entries in total and 1,500 per namespace (least recently read evicted first); 1,000 decoded entries in memory. The Android AsyncStorage ceiling is 512 MB (a ceiling, not a reservation).

## 3. Bugs fixed

### 3.1 P0: an unreadable index wiped the entire cache at launch

`AsyncStorageCacheStorage.getIndex()` swallowed every read or parse error and returned `[]`. The launch cleanup (`sweepOrphans`) then treated every stored body as an orphan, because none appeared in the index, and deleted it. Reproduced by `src/cache/__tests__/indexLoadFailure.test.ts`: before the fix, 3 of 3 bodies were deleted.

Likely triggers on Android:

- The index is one AsyncStorage value. At the 5,000-entry cap it was about 1.7 MB (estimated at about 344 B per entry). Android's SQLite CursorWindow refuses to read a single value over about 2 MB, and there is no override in the project.
- A corrupt write.

Fix (first commit on the branch):

- `getIndex()` rejects when an index exists but can't be read or parsed. It returns `[]` only when none exists.
- The orphan sweep **re-adopts** any orphan in a managed namespace whose body parses and is not past hard expiry. It deletes only unparseable, expired or unmanaged bodies. This also covers entries lost to a crash before the 2 s write-behind flush.
- Compact persisted index v2: rows grouped by namespace as positional arrays, with `hashedKey` derived on load. It is under 60% of v1 size; 5,100 entries fit well under 1 MB (tested). v1 is still read, so no migration step is needed.
- New metrics `index_load_failed` and `index_orphans_adopted`.

### 3.2 Discussion list refetched every 15 minutes

- The MAL forum list was stored in `MAL_FORUM_TOPIC`, sharing a namespace, eviction cap and policy with topic last pages.
- It passed a per-call `expiryFrom` of "15 minutes or the Jikan `Expires` hint". The MAL path has no hint, so its effective soft TTL was always 15 minutes.
- Data-driven expiry bypasses the change-rate multiplier, so the backoff never applied either.

The list now has its own `MAL_FORUM_LIST` policy (4 d, backoff) and no per-call expiry. A one-time refetch per anime follows the upgrade: old entries stay in the old namespace until they expire.

### 3.3 Feeds disappeared after 24 hours

Hard TTL is also the retention bound: launch and background eviction delete entries past it. With a 24 h hard TTL, opening Home two days later found nothing on disk and blocked on the network. Feeds now keep 14 days and show the old copy while a background refresh runs.

### 3.4 Smaller items

- **ImgBB:** `tryResolveImgBbUrl` (rich text in reviews and comments) did a raw `fetch` of the HTML page on every mount. It is now cached persistently, including "page has no image". Network errors are not cached.
- **Aspect ratios:** `Image.getSize` ran on every mount of an inline image. Ratios are now memoized per session (500 entries).
- **AniSkip:** moved into the layer: evicted, counted in insights, removed by "clear cache". Legacy `featherneko_aniskip_*` keys are swept once.
- **Duplicate storage:** a topic page fetched as "last" that turned out to have a next page was stored twice (short and long namespace). The short copy is now dropped.

## 4. Network call inventory

All calls go through the wrapper (`fetchWithSourceHealth`, `postJsonWithSourceHealth`, `fetchConditional` or `anilistGraphql`) unless marked raw.

| Area | Call sites | Cache | Verdict |
|---|---|---|---|
| AniList details, reviews, review body, characters, character page, relations, recommendations | `animeDetails.ts`, `review.tsx`, `character-list.tsx`, `character/[id].tsx`, `related-anime-section.tsx`, `recom-grid.tsx` | `cachedQuery` / `useCachedQuery` | OK |
| AniList volatile refresh | `batchVolatile.ts` (batched `idMal_in`) | skips fresh ids | OK |
| AniList feeds, lists, genre, calendar, search, trending, discover pools, airing alerts, watchlist airing | `home.tsx`, `infinte-scroll-list.tsx`, `genre/[genre].tsx`, `calendar.tsx`, `search.tsx`, `discover/sources.ts`, `episodeAlertsSync.ts`, `watchlist.tsx` | `cachedQuery` | OK |
| MAL forum list, topics, episode map | `forumList.ts`, `malForumScrape.ts`, `topicPages.ts`, `malClient.ts`, `episodeForumTopic.ts` | `cachedQuery`; the map uses the legacy facade (stale-tolerant, negative backoff) | OK |
| Kitsu episodes, id resolver | `kitsuEpisodePages.ts` (ETag), `kitsuResolver.ts` | `cachedQuery`, `KITSU_ID_MAP` with negatives | OK |
| Kitsu "did you mean" | `searchSuggest.ts` | memory memo only | Minor: could persist (a few KB per query) |
| AniSkip | `aniskip.ts` | now `ANISKIP_SEGMENTS` | Fixed |
| ImgBB page scrape | `content/rich-text/render.tsx` | now `RESOLVED_IMAGE_URL` | Fixed (still raw `fetch`, but behind the cache) |
| Direct stream providers | `direct/http.ts` (raw axios) | show match persisted (`PROVIDER_SHOW_MAP`); streams memory-only | Correct: signed stream URLs expire in hours |
| Torrent indexers | `torrent/torrentFetch.ts` (raw axios) | 5 min memory | Correct: volatile, user-triggered |
| Debrid, MAL/AniList sync, OAuth | `debrid/*`, `sync/*` | none | Correct: account-specific writes and tokens |
| Kuhi (self-hosted stream API) | `kuhiAdapter.ts` (raw axios) | none | Correct: the user's own server; status only from settings |
| Local server health | `localServer.ts` | none | Correct: localhost |
| Vault | `vault/queries.ts`, `vault/playback/media.ts` | memory only (`vault/memCache.ts`) | Intentional: never persisted outside the encrypted store |

## 5. Not fixed: recommendations

### 5.1 Images (done in the second revision)

Every remote image now goes through `expo-image` with `cachePolicy="memory-disk"`:

- covered: `ImageWithFallback` (58 usages), `RichImage` in reviews and comments, avatars, calendar covers, the details hero backdrop, player posters and prefetching;
- images are cached by URL, survive restarts, and don't depend on CDN headers;
- Android uses Glide's disk cache (about 250 MB, least-recently-used); iOS uses SDWebImage. iOS's default policy also drops files not used for about a week, which expo-image does not expose for configuration.

Vault images use `cachePolicy="memory"`: never written to disk. Their memory copies are cleared when the vault screens unmount or the vault is disabled. "Clear everything" in settings also clears both image caches.

`RichImage` now reads the aspect ratio from `onLoad` instead of a separate `Image.getSize` decode.

### 5.2 Index write amplification

Every debounced flush (2 s after any write, and on backgrounding) rewrites the whole index. The v2 format shrinks each flush to roughly half, but it is still the full index. If insights show frequent flushes during browsing, shard the index per namespace and flush only dirty shards.

### 5.3 `localDb` side store

`src/utils/localDb.ts` keeps `featherneko_local_anime_*`, `featherneko_local_episodes_*` and `featherneko_episode_repair_*` keys outside the cache index. They are never evicted and not removed by "clear cache". They partly duplicate `ANIME_MEDIA_*` and `KITSU_EPISODES_PAGE`. Either bring them under the index with a long hard TTL, or include them in "clear everything" and cap them.

### 5.4 Memory LRU size (done)

Raised from 500 to 1,000 entries.

### 5.5 Risk: installing an older build after this one wipes the cache once

Builds older than this branch read the v2 index, find no array, treat it as empty, and run their own (old) orphan sweep, which is the P0 wipe. This only happens on a downgrade, or when installing a dev build from a branch that predates this one (for example the `worktree-*` branches based on older `main`). Merge this branch into active branches to avoid it. The cost is one full refetch, not corruption.

### 5.6 Verify on device

Unit tests cover the logic. Still to check on an Android build:

- the index survives a heavy session (cache insights: `index_load_failed` stays 0);
- reopening a discussion and its reviews after a day shows no requests in the per-source counters.

### 5.7 Native sources outside git

`plugins/android/localserver/*.kt` (local HTTP server, torrent stream engine) is matched by the `android/` rule in `.gitignore`, so it exists only in the main checkout. A fresh clone or worktree cannot build the app. Add `!plugins/android/` to `.gitignore` and commit those files.

## 6. Why "2 MB" is not a storage limit

The app can store far more than 2 MB. Two different limits exist:

- **Total size.** The response cache lives in AsyncStorage's SQLite database. Its ceiling is now 512 MB, and the file grows only as needed. Images are separate files in expo-image's disk cache (about 250 MB on Android). Apps that take gigabytes keep large media or databases on disk the same way.
- **One value.** Android reads SQLite rows through a 2 MB buffer (CursorWindow). One AsyncStorage key larger than that cannot be read back. The cache stores each entry under its own key (an entry is a few KB to a few tens of KB), so this only mattered for the one value that held the whole index. That index is now about 0.6 MB at 5,000 entries and about 1 MB at the 8,000 cap (measured; a test keeps it under 1.5 MB). Even if it ever failed to load, the launch sweep re-adopts every entry instead of deleting it.


## 7. Discover and the shared series record (third revision)

Discover builds its feed from three kinds of AniList request. Each is cached so that work done anywhere in the app is not repeated.

| Request | Cached as | Fresh for | After that |
|---|---|---|---|
| "Because you liked X" recommendations | **one entry per seed series** (`DISCOVER_SEED_RECS`, `seed:<id>`) | 7 d | served instantly, refreshed in one background request |
| Taste / explore pool pages (25 cards) | one entry per query + page (`DISCOVER_POOL_PAGE`) | 3 d | same |
| Library genres/tags (taste profile) | **one entry per series** (`DISCOVER_CARD`, `card:<id>`) | 30 d | same |

**What changed:**
- **Recommendations are cached per seed.** They used to be cached per 6-seed group. Seeds rotate, so nearly every new group missed the cache and re-downloaded seeds it already had. Now a new group requests only the seeds it has never seen, still in one query (`cachedBatch`). A seed AniList returns nothing for is remembered as empty.
- **Library lookups are cached per series.** Any series that has appeared in any Discover response (recommendation, pool page, earlier lookup) costs no request. Only unseen ids are fetched. Ids AniList won't return are remembered as empty.
- **Every Discover card fills the shared series record** (`ANIME_MEDIA_STABLE`), using `fill-missing` mode: only fields the record lacks are added. A card never overwrites data the details screen fetched (full synopsis, genres, rankings, totals). It never writes the volatile segment either (status / score / airing), because a card carries no airing timing and would make stale airing info look fresh.
- **Home's feed now merges instead of replacing.** Its feed fragment used to overwrite the complete details record, which erased the review/recommendation totals. Opening that series next time then forced a full details refetch. Now fields Home doesn't carry are kept (`prefer-new` mode), so the record stays complete.
- **Details renders partial records at once.** For a series seen on Home or in Discover but never opened, the details screen shows title, cover, synopsis and genres immediately. It then makes one request for the details-only fields (reviews/recommendations totals, rankings, airing schedule). On failure it keeps the partial view and retries quietly, at most 5 times, cancelled when the screen closes.
- **Merge reads are quiet:** they are not counted in Cache Insights and do not refresh LRU order.

**Freshness:**
- Recommendations are at most 7 days old before a background refresh (AniList's community recommendations move slowly).
- "Not outdated" in the sense of not showing shows the user already watched, liked or noped is the feed's job (filters and the seen set), not the cache's, and is applied on every render.

**Leftovers:** entries under the old keys (6-seed group keys and `ids:` lookups in `DISCOVER_POOL_PAGE`) are no longer read. Normal eviction removes them (pool pages: hard TTL 30 d, LRU caps).

**Tests:** `src/discover/__tests__/sourcesCache.test.ts` and the "partial writes" / "seen only in Discover" cases in `src/entities/__tests__/detailsCache.test.ts`.
