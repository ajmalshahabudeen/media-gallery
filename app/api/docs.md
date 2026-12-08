# app/api/

Next.js App Router API endpoints for auth, media library, admin management, adult policy, and RedGifs.

## Routes

- `admin/adult-control/route.ts` — Admin-only `GET`/`PATCH`/`PUT` endpoint managing `AdultControlConfig` (master `adultFeaturesEnabled` switch and scalable per-provider toggles). Created for Web and Mobile Admin Adult Control panels.
- `admin/users/route.ts` — Admin-only user CRUD (`GET`, `POST`, `PATCH`, `PUT`, `DELETE`), including per-user `adultAccess` (`inherit` | `allowed` | `blocked`) overrides.
- `admin/logs/route.ts` — Admin-only `SystemLog` query and clear endpoints.
- `adult/status/route.ts` — Authenticated `GET` endpoint returning the calling user's effective adult permissions (`getEffectiveAdultStatusForUser`). Created for mobile app strict gating.
- `redgifs/feed/route.ts` — Strictly adult-gated (`403` when disabled) RedGifs Reels feed (`trending`, `top7`, `top28`, `latest`, `favorites`). Created using `lib/redgifs-client.ts` and `lib/redgifs-mapper.ts`.
- `redgifs/search/route.ts` — Strictly adult-gated RedGifs search (`gifs`, `creator`, `creators`, `niche`, `niches`, `suggest`) returning `videos`, `suggestions`, `niches`, `creators`, and `creator` via `lib/redgifs-client.ts`. Created for mobile RedGifs search modal.
- `redgifs/stream/route.ts` — Strictly adult-gated HTTP `GET`/`HEAD` video/image stream proxy forwarding `Range`/`206`/`?full=1` cleanly to `proxyRedgifsStream` for `expo-video` and `expo-image`. Created to prevent 403 User-Agent/IP CDN rejections.
- `media/favorites/route.ts` & `media/saved/route.ts` & `media/saved/folders/**` — Updated to persist adult metadata (`source`, `provider`, `isAdult`, `thumbnailUrl`, `remoteUrl`, `metadataJson`) and strip all adult items unless `includeAdult=1` and Admin policy permits them.
- `media/**`, `auth/[...all]/route.ts`, `health/route.ts`, `server/ping/route.ts`, `system/**`, `user/profile/route.ts` — Existing authentication, local/Host-Bridge media streaming (`503` on temporary drive disconnects or unreachable Host Drive Bridge), scan cache preservation across drive disconnects (`media/scan`), upload/mkdir/subfolders/folder validation via `lib/host-bridge.ts`, healthcheck, backup/restore, and profile endpoints.
