# mobile/src/app/

Expo Router entry routes and root navigation layouts for the mobile app.

## Files

- `_layout.tsx` — Root layout configuring `SafeAreaProvider`, `GestureHandlerRootView`, `AppLockGate`, `RootErrorBoundary`, splashscreen bootstrap, cleanup of native `expo-video` cache (`clearVideoCacheAsync`) and any legacy `reels/` cache directory on startup, and Stack registration for `saved` and `fullscreen-video`.
- `index.tsx` — Initial auth redirect route (`/(tabs)` vs `/(auth)/sign-in`).
- `saved.tsx` — Instagram Collections-style Saved screen displaying virtual DB save folders (`All Saved`, `Main Save`, and custom folders) with 2x2 thumbnail collages (resolving both local and RedGifs thumbnails), folder CRUD modals, 3-column saved reel grid, and folder-scoped vertical Reels playback.
- `fullscreen-video.tsx` — Dedicated landscape-capable fullscreen video screen using `expo-video` and `YoutubePlayerOverlay`.
- `(auth)/` — Authentication screens (`sign-in`, `sign-up`).
- `(tabs)/` — Bottom tab screens (`index`, `reels` with policy-gated `activeReelSource` passing, `favorites`, `settings` with strict Admin-gated persistent Adult Content + RedGifs toggle, focus policy/session refresh, & WebView login, `admin` with Users + Adult Access cycling / Logs / Adult Control tab, and `_layout.tsx` adding scalable long-press `ReelSourcePopover` on the Reels tab icon).
