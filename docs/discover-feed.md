# Discover feed

Infinite, full-screen recommendation feed (tab 2). All on-device: Redux + AniList through the cache layer.

**Sources** (`src/discover/sources.ts`, mixed by `mixer.ts`): `rec` = AniList recommendations of seed shows (liked → completed → watching → plan), `taste` = genre-filtered pages, `explore` = off-taste pages (gem / wild / trending). Explore share ε = 0.30 − 0.18·strength; Surprise mode forces 0.6.

**Taste** (`src/state/tasteSlice.ts`, own throttled persist): explicit genre/tag weights (90 d half-life) + capped seen/nope/skip lists. Implicit taste is derived from watchlist/history/continue-watching at rank time (`useImplicitTaste`), never copied. In-session vector re-ranks the unseen tail after every action (current + next 2 cards stay locked).

**Budget**: AniList is capped at 30 req/min app-wide (`sourceConfig.ts`). Cold open ≤ 3 requests, warm 0; refills run at background priority. Cache: `DISCOVER_SEED_RECS` (60 entries), `DISCOVER_POOL_PAGE` (150), normalized payloads only.

**Mature content (NSFW)**: Settings toggle, off by default. Off → `Ecchi` excluded from queries and filtered client-side. On → Ecchi allowed, picker offers it, ecchi library titles count as taste. `isAdult` titles are never shown. Per-title **Hide from list** (watchlist menu) removes a title from the watchlist, Continue Watching, watch history, Home recommendation seed, alerts/inbox/bell and "Because you liked X" labels, but still counts toward taste.

**Debug**: dev builds only, long-press the reason chip for source / seed / rating.
