# lib/

Shared server and utility modules for the Next.js web application.

## Key Saved Media & Adult Control Modules

- `saved-media.ts` — Database-only virtual save folder helpers (`ensureDefaultSaveFolder`, `getSavedStateForUser`, `quickSaveToDefaultFolder`, `toggleMediaInSaveFolder`, `setMediaSaveFolders`, `unsaveMedia`) backed by Prisma (`SaveFolder`, `SavedMedia`, `SavedMediaFolder`) with `"Main Save"` default folder, zero filesystem writes, and strict `allowedAdultProviders` filtering so adult saved items stay hidden when disabled.
- `adult-policy-shared.ts` / `adult-policy-shared.test.ts` — Pure shared Adult Control provider registry (`ADULT_PROVIDERS_REGISTRY`), JSON toggle parser/sanitizer, effective user status resolver (`resolveEffectiveAdultStatus`), SSRF-safe RedGifs CDN URL allowlist (`isAllowedRedgifsMediaUrl`), and Bun unit tests. Created to keep policy logic decoupled from Prisma for fast testing and client/server sharing.
- `adult-control.ts` — Server-side Prisma + Redis adult control helpers (`getAdultControlConfig`, `updateAdultControlConfig`, `getEffectiveAdultStatusForUser`, `requireAdultProviderAccess`, `resolveAllowedAdultProvidersForRequest`) with SystemLog auditing. Created to enforce strict `403` gating across RedGifs and adult media routes.
- `redgifs-client.ts` — Server-only bridge communicating with the local `scrazzz/redgifs` Python HTTP daemon (`127.0.0.1:38480`, with CLI fallback for local dev), forwarding optional `X-Redgifs-Token` / `X-Redgifs-User-Agent`, Redis discovery caching, and Range-capable RedGifs stream proxying (`proxyRedgifsStream`). Created to bridge Next.js API routes to `scripts/redgifs_service.py`.
- `redgifs-mapper.ts` — Maps `RedgifsItemDTO` entries into Reels items and joins user `FavoriteMedia`/`SavedMedia` state (`attachUserFlagsToRedgifsItems`). Created so feed and search routes share identical mapping logic.
