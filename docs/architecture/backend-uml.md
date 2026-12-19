# Backend UML

## Scope

**This repository has no backend.** All network I/O is performed by the client (Expo/React Native app) against external, third-party APIs. No server process, no controller/service/repository layer, no application database.

- **AniList** — graphql.anilist.co (GraphQL)
- **Kitsu** — kitsu.io/api/edge (REST)
- **AnimeAPI** — configurable base URL (default animeapi.net) (REST)
- **Jikan/MAL** — used for forum/reviews (REST)

Optional **local tooling:**

- **scripts/stream-proxy.js** — HTTP proxy for stream URLs (e.g. to avoid 403 on some CDNs). Run separately (`npm run stream-proxy` or similar). It is not part of the Expo app runtime.

No controller/service/repository, no server process, and no database are present in the repo. Therefore no backend UML (class diagrams, request lifecycle, etc.) is produced.

For request lifecycle and data flow from the **client** perspective, see:

- **docs/architecture/data-flow.md**
- **docs/repo-architecture-audit.md** §10 (Data Flow Audit), §11 (Software Runtime Flow)
