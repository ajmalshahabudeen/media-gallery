# app/dashboard/

Next.js App Router dashboard pages.

## Saved, Admin & Adult Control Routes

- `saved/page.tsx` — Instagram Collections-style Saved page showing virtual database save folders (`All Saved`, `Main Save`, and custom folders) with 2x2 thumbnail collages, folder creation/rename/delete dialogs, saved media grid, and folder-scoped vertical Reels playback.
- `adult-control/page.tsx` — Admin-only Adult Control dashboard page using shadcn UI (`Card`, `Switch`, `Badge`, `Alert`) to manage the master Adult-Only Features toggle and scalable per-provider toggles (`RedGifs`, etc.). Created to enforce strict server-wide adult gating.
- `users/page.tsx` — Admin User Management DataTable and dialogs, extended with an **Adult Access** column (`Inherit`, `Allowed`, `Blocked`) and per-user Adult Access override dialog.
- `settings/page.tsx` — Media library folder configuration (Windows Host Drive Bridge paths, Linux/Docker mounts), Prisma Studio controls, PWA setup guide, and Backup & Restore Hub.
