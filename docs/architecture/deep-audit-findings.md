# Deep Audit Findings

Focused list of structural, frontend, data, and quality issues with severity, impact, **exact file paths**, and recommended direction. Aligned with **docs/repo-architecture-audit.md** §13 (and §12.1 Contradictions, §13.1–13.3).

---

## Structure

| # | Finding | Severity | Why it matters | Files | Recommendation |
|---|---------|----------|----------------|------|----------------|
| 1 | **Anime slice dead for details/recommendations/characters** | High | Redux animeSlice (animeDetails, recommendedAnime, characters) is **never written to**; no component dispatches setAnimeDetails, setRecommendedAnime, or setCharacters. Selectors selectAnimeDetails, selectRecommendedAnime, selectCharacters are never imported. Details use cache + Context; character-list uses get('ANILIST_CHARACTERS') + local state; recom-grid uses get('ANILIST_RECOMMENDATIONS'). | `src/state/animeSlice.ts` (L22–54 reducers), `src/state/selectors/index.ts` (L15–33), `src/state/rootReducer.ts`, `app/(root)/anime/details/[id].tsx`, `src/components/character-list.tsx` (L29–30, L40–84), `src/components/recom-grid.tsx` | Remove anime reducer and unused selectors; or introduce single write path. Prefer removal to avoid duplicate source. |
| 2 | **watch-episode.tsx size and complexity** | High | ~680 lines, many useEffects; hard to test and refactor; easy to introduce bugs when changing deps or order. | `app/(root)/anime/watch-episode.tsx` | Extract: (1) useResumeFromParams, (2) useStreamingProviderPick + useStreamingLinks, (3) useProgressSync; keep screen as composition. |
| 3 | **No dedicated selectors for episode progress by anime** | Low | EpisodesList and watch-episode both derive progress key from malId+episodeNumber; small duplication. | `src/state/episodeProgressSlice.ts`, `src/components/episodes-list.tsx` | Use `selectEpisodeProgress` from slice everywhere; or add `selectProgressMapForAnime(state, malId)`. |
| 4 | **Flat structure under src/** | Low | Components, utils, state are top-level; no feature folders. Not wrong, but scaling may require grouping. | `src/` | Optional: introduce `src/features/` or keep current structure and enforce boundaries via imports. |

---

## Frontend

| # | Finding | Severity | Why it matters | Files | Recommendation |
|---|---------|----------|----------------|------|----------------|
| 5 | **Heavy data logic in home.tsx** | Medium | Home feed fetch, cache read/write, retry, discovery recs all in one screen; ~300 lines. | `app/(root)/(tabs)/home.tsx` | Extract `useHomeFeed()` and/or move fetch + cache logic to a small homeFeed service or hook. |
| 6 | **Details screen fetches and rate-limit cooldown in one component** | Medium | fetchAnimeByMalId, 429 handling, interval for cooldown all inline. | `app/(root)/anime/details/[id].tsx` | Extract `useAnimeDetail(malId)` returning { anime, loading, error, rateLimited, retry }. |
| 7 | **useEffect dependency comments in watch-episode** | Medium | One effect explicitly omits selectedAnime/selectedEpisode from deps to avoid re-runs; correct but fragile. | `app/(root)/anime/watch-episode.tsx` | Document in a short comment at top of effect; or move to a ref-based “initial params” and depend only on params. |

---

## Data / Contracts

| # | Finding | Severity | Why it matters | Files | Recommendation |
|---|---------|----------|----------------|------|----------------|
| 8 | **Anime type vs Anilist shape** | Low | `src/types/index.ts` Anime type; many places cast or use `as` for AniList response (e.g. coverImage.large). | `src/types/index.ts`, details, watch-episode | Add a small AnilistMedia type and mapper to app-level Anime or use a single source-of-truth type. |
| 9 | **Episode: Kitsu vs localDb** | Low | Episode from Kitsu (id, attributes) vs LocalEpisode (malId, number, thumbnail, image); mapping in episodes-list and watch-episode. | `src/types/index.ts`, `src/utils/localDb.ts`, episodes-list | Keep types; ensure one place that maps Kitsu → LocalEpisode so logic doesn’t drift. |
| 10 | **env vars typed via @env** | Low | react-native-dotenv exposes env; typings may be partial. | `@env`, .env.example | Document all used env vars in .env.example and ensure env.d.ts or similar lists them. |

---

## Quality

| # | Finding | Severity | Why it matters | Files | Recommendation |
|---|---------|----------|----------------|------|----------------|
| 11 | **animeSlice guards** | Low | Reducers do `if (!state.animeDetails) state.animeDetails = {}` etc. Suggests possible misuse or hydration edge case. | `src/state/animeSlice.ts` | Keep guards if persist rehydration can leave undefined; otherwise simplify and add tests. |
| 12 | **Tests only in cache and content** | Medium | No tests for screens, Redux flows, or streaming. | `src/cache/__tests__/`, `src/content/rich-text/__tests__/` | Add unit tests for selectors and key reducers; integration tests for cache + fetchWithStaleFallback; consider one smoke test for watch-episode flow. |
| 13 | **Dead code: cacheStore.ts and anime slice write path** | Medium | `src/cache/cacheStore.ts` is never imported (grep: no matches). Anime slice setAnimeDetails/setRecommendedAnime/setCharacters are never dispatched. | `src/cache/cacheStore.ts`, `src/state/animeSlice.ts`, package.json (`@consumet/extensions`) | Remove cacheStore.ts or mark legacy; remove or repurpose anime slice for details; remove @consumet/extensions if unused. |

---

## Security / Performance / Reliability (summary)

- **Security:** PASSWORD_HASH in env—keep .env out of repo; document secret handling. Auth is client-only (acceptable for product).
- **Performance:** Reselect used; FlatList for lists; cache memory capped; no obvious N+1 for same key (cache coalescing).
- **Reliability:** Source health and fetchWithStaleFallback reduce load when rate-limited; home has retry with backoff; watch-episode uses cancellation in async effects.

---

## Prioritized recommendations (short)

**Quick:** Document env/auth; use selectEpisodeProgress everywhere; add one “current anime detail” selector if keeping anime slice.

**Medium:** Extract hooks from watch-episode and from home/details; clarify anime source of truth.

**Larger:** Optional thunks for heavy flows; feature folders or clear boundaries; structured logging / error reporting.

**Long-term:** Keep cache + localDb as data layer; migrate watch-episode to smaller modules; remove or repurpose anime slice (currently dead write path for details/characters/recommendations).

---

### Top 10 architecturally important files (from main audit §17)

1. `src/cache/cacheService.ts`  
2. `src/state/store.ts`  
3. `app/(root)/anime/watch-episode.tsx`  
4. `src/cache/index.ts`  
5. `src/cache/animeMediaCache.ts`  
6. `src/components/episodes-list.tsx`  
7. `app/(root)/anime/details/[id].tsx`  
8. `src/utils/streamingApi.ts`  
9. `src/utils/localDb.ts`  
10. `app/_layout.tsx`

---

*See also: **docs/repo-architecture-audit.md** §12.1 (Contradictions), §13 (Deep Audit Findings), §13.1–13.3 (Dependency direction, Domain logic leaks, Duplicated state/types/API), §14–16, §17 (Top 10 files).*
