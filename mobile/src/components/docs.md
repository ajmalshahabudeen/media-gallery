# mobile/src/components/

Shared React Native components for the Expo mobile app.

## Files

- `AppLockGate.tsx` — Device biometric/screen-lock overlay triggered on open and background return (typed for RN 0.88 `AppStateStatus`), plus strict adult reset (`resetActiveReelSource`) on backgrounding and policy refresh on resume.
- `RedgifsLoginModal.tsx` — In-app `react-native-webview` modal for RedGifs sign-in token capture (filtering out `client/...` `/v2/auth/temporary` guest JWTs via `redgifs-jwt.ts`, offering explicit existing-account confirmation / switch-account reset, and supporting `scrazzz/redgifs` temporary guest token fallback). Created for Mobile Settings RedGifs login.
- `RedgifsSearchModal.tsx` — Live search modal for RedGifs Tags (`suggest` + matching video previews), Creators (`mode=creators` trending & live creator search with avatars/badges), and Niches (`mode=niches` popular & live niche search with thumbnails/counts), supporting direct query launch and error display. Created for RedGifs Reels discovery.
- `ReelSourcePopover.tsx` — Scalable anchored popover menu shown on long-pressing the Reels tab icon to switch between `Reels`, `RedGifs`, and future registered providers. Created for scalable source switching.
- `InstagramFeed.tsx` — 3-column flush square gallery grid supporting both local and RedGifs thumbnails via `resolveMediaThumbnailUrl`.
- `MediaLibraryScreen.tsx`, `MediaControlsHeader.tsx`, `MediaListRenderer.tsx`, `MediaUploadSheet.tsx`, `IndexingProgressBanner.tsx`, `ServerConfigModal.tsx`, `SwipeableTabScreen.tsx`, `tab-bar-style.ts`, `tab-slide.ts` — Shared library UI, upload sheet, and tab navigation helpers.
- `preview/` — Media preview viewers and Reels components.
