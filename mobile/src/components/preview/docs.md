# mobile/src/components/preview/

Media preview and playback components for the mobile Expo app.

## Files

- `ReelItem.tsx` — Vertical reel video slide using `expo-video` (`useVideoPlayer` + `VideoView`) with native `useCaching` playback (`&full=1` stream URL resolved via `resolveMediaFileUrl` for both local and RedGifs streams, with auto-fallback to uncached chunked streaming on error), ref-stabilized `[player]`-only listener `useEffect` (preventing 250ms `timeUpdate` pause/play audio chops and preserving pause state via `isUserPausedRef`), tap/double-tap gestures (play/pause, ±10s skip, heart like), mute toggle, gallery preview button, Save bookmark button (1-tap quick save / folder sheet, long-press to open `/saved`), and custom scrub bar (`ReelSeekBar`).
- `ReelsFeed.tsx` — Vertical paging `FlatList` for the Reels tab supporting both `"local"` Reels (`All` / `Favorites` / Shuffle) and `"redgifs"` Reels (`Trending` / `Top` / `Liked` + `RedgifsSearchModal` with `@creator`/`/niche`/`selectedGifId` jump + Refresh) with identical vertical player UI, viewability-driven active reel playback, Save toast + folder picker integration, optional scoped folder playback mode, modal gallery preview handoff, forced-visible top filter chrome on loading/empty/error states, Go Back + Retry actions when empty (fixing Liked-tab lockups), compact RedGifs top bar, and Android hardware Back handling.
- `SaveFolderSheet.tsx` — Instagram-style Save toast banner (`SaveToastBanner`) and bottom sheet (`SaveFolderSheet`) for toggling virtual DB save folders (`Main Save` and custom folders), creating new folders inline, and unsaving media.
- `FilePreviewModal.tsx` — Full-screen modal viewer for images, videos, audio, and documents with drag-to-close gesture, YouTube-style Up Next list, and `resolveMediaFileUrl` / `resolveMediaThumbnailUrl` support for local + RedGifs items.
- `VideoPlayerView.tsx` — Inline and fullscreen playback share one `expo-video` player and video surface. The preview resizes the surface when fullscreen opens or closes.
- `AudioPlayerView.tsx` — Audio player component using `expo-video`.
- `ImageViewerView.tsx` — Zoomable/pannable image viewer.
- `MediaCard.tsx` — Grid/list card renderer for media items and thumbnails (supporting local and RedGifs thumbnails).
- `useDragToClose.ts` — Reanimated drag-to-close gesture hook for preview modals.
- `youtube-player-overlay.tsx` — Shared player chrome overlay (seek bar, skip hints, speed toggle, volume/brightness HUD).
