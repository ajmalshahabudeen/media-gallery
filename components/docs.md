# components/

Shared React client components for the Next.js Web application (using shadcn UI).

## Files

- `DashboardLayoutClient.tsx` — Responsive sidebar + sticky top chrome wrapper for `/dashboard/*`, including admin-only navigation links (`Users`, `System Logs`, and `Adult Control`), fullscreen toggle, and Reels scroll auto-hide sync.
- `BackupRestoreHub.tsx` — System backup export and guided restore hub in Settings.
- `IndexingProgressBanner.tsx` — Live media scanner progress banner and unmounted/disconnected external drive warning alert with Host Drive Bridge troubleshooting guidance.
- `MediaUploadPanel.tsx` — Library subfolder picker and multi-file uploader.
- `PwaInstallPrompt.tsx` — LAN PWA installation prompt and Chrome origin flag helper.
- `ServiceWorkerRegister.tsx` — Registers `public/sw.js` for offline LAN recovery.
- `loader.tsx`, `mode-toggle.tsx`, `theme-provider.tsx` — Loading skeleton and theme switching UI.
- `preview/` — Media preview, gallery grid, Reels feed, and virtual Save folder dialogs.
- `ui/` — shadcn UI primitives (`switch`, `dialog`, `card`, `sidebar`, etc.).
