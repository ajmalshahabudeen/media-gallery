# mobile/src/lib/

Mobile client utilities, API/auth helpers, playback state helpers, and Bun unit tests.

## Files

- `api.ts` — Server URL & Better-Auth session token persistence, `apiFetch` (ensuring `loadRedgifsSession()` is hydrated before attaching `X-Redgifs-Token` and `X-Redgifs-User-Agent` on `/api/redgifs` calls), `pingServer`, local media/thumbnail URL builders, and `buildRedgifsStreamUrl` / `resolveMediaFileUrl` / `resolveMediaThumbnailUrl` helpers.
- `adult-settings.ts` / `adult-settings.test.ts` — App-side `AsyncStorage` persistence for user adult toggle preferences (`adultContentEnabled`, `enabledAdultProviders`) and cached `AdultPolicyStatus`, plus Bun unit tests. Created so Settings adult preferences stay intact across app restarts and temporary offline periods.
- `reel-providers.ts` / `reel-providers.test.ts` — Scalable `REEL_PROVIDERS_REGISTRY`, policy visibility filtering (`getVisibleReelProviders`, `isAdultProviderEnabled`, `resolveSourceAfterPolicyChange`, `filterVisibleMediaByAdultPolicy`), and Bun unit tests. Created to support Reels, RedGifs, and future adult providers uniformly.
- `redgifs-jwt.ts` / `redgifs-jwt.test.ts` — Pure JWT payload decoder and guest-token filter (`decodeRedgifsJwtPayload`, `isGuestRedgifsPayload`, `isGuestRedgifsToken`, `extractRedgifsUsername`) rejecting RedGifs `/v2/auth/temporary` `client/...` JWTs, plus Bun unit tests. Created to keep WebView auth capture from confusing anonymous guest tokens with account logins.
- `redgifs-auth.ts` / `redgifs-auth.test.ts` — Persistent app-side RedGifs session manager (`loadRedgifsSession`, `saveRedgifsAccountSession`, `saveRedgifsGuestSession`, `clearRedgifsSession`) storing WebView-captured user tokens + userAgent (or guest metadata) in `AsyncStorage` as primary store (avoiding Android SecureStore 2KB limits) with `SecureStore` migration/mirroring and self-healing for `client/...` guest tokens, plus Bun unit tests. Created for persistent RedGifs authentication across app restarts.
- `app-lock.ts` — Biometric/device app-lock utilities.
- `auth-session.ts` / `auth-session.test.ts` — Session token helpers and tests.
- `folder-filter.ts` — Client-side folder filtering helper for media lists.
- `groupMedia.ts` — Media grouping/sorting helpers.
- `network-scan.ts` — LAN subnet discovery helper for locating the media server.
- `playback-session.ts` / `playback-session.test.ts` — Shared inline-to-fullscreen playback handoff state and tests.
- `fullscreen-playback.test.ts` — Unit tests for fullscreen video playback behavior.
- `player-progress.test.ts` — AST/VM tests verifying `timeUpdateEventInterval` setup across `expo-video` players.
- `reel-overlay.test.ts` — Source-level regression tests for `ReelItem` overlay, native `useCaching` + `&full=1`, `[player]`-only listener lifecycle, `seekTolerance`, Save bookmark button, absence of `replaceAsync` / `ReelCacheManager`, and `ReelsFeed` empty/Liked chrome visibility + Go Back navigation.
- `saved-login.ts` — Saved credential helper for sign-in convenience.
- `upload-form.ts` / `upload-form.test.ts` — Upload form validation helpers and tests.
- `upload-media.ts` — Multipart media upload helper.

*(Legacy `cache.ts` / `ReelCacheManager` was removed in favor of `expo-video` native `useCaching`.)*
