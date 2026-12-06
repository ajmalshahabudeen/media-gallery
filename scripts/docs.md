# scripts/

Python background workers, media indexers, and CLI administration utilities.

## Files

- `drive-bridge.ts` — Lightweight Windows HTTP/Range host drive bridge listening strictly on `127.0.0.1:38481` (reached from Kiri containers via `host.docker.internal`), providing authenticated `/drives`, `/stat`, `/list`, `/walk`, `/file`, `/mkdir`, and `/upload` endpoints that survive USB HDD disconnects/reconnects without stale WSL2 9p mounts or Kiri `rprivate` bind-mount failures.
- `drive-bridge-utils.ts` / `drive-bridge.test.ts` — Pure Windows/container path validation, traversal guards, disconnect errno detection, `.env` loader, and Bun unit tests.
- `start-drive-bridge.bat` / `stop-drive-bridge.bat` — Windows background launcher (with per-user Startup shortcut registration) and stopper for `drive-bridge.ts`.
- `host_bridge_client.py` — Shared Python HTTP client for `scanner.py` and `preview_generator.py` to talk to `scripts/drive-bridge.ts` via `host.docker.internal` / `host.kiri.internal`.
- `scanner.py` — Multiprocessing/Host-Bridge filesystem media indexer writing file metadata to Redis, pushing preview jobs, and detecting mid-scan drive disconnects (`ENODEV`/`EIO`/offline) instead of returning 0 files.
- `preview_generator.py` — Background daemon generating WebP image thumbnails and video hover sneak peeks into Redis via local disk or Host Drive Bridge HTTP streams, deferring/re-queuing tasks with backoff when external drives temporarily disconnect.
- `make-admin.ts` — Bun CLI script to promote a user email to the `admin` role in SQLite.
- `redgifs_service.py` — Local `aiohttp` + CLI microservice built on `scrazzz/redgifs` (`redgifs.aio.API`) and live RedGifs v2 HTTP routes, supporting `/v2/auth/temporary` (`api.login()`) guest token caching, optional `X-Redgifs-Token` + `X-Redgifs-User-Agent` account session headers with automatic fallback, `/feed`, `/search` (`suggest` via `/v2/search/suggest`, `gifs` via `/v2/gifs/search?query=...`, `creators` via `/v2/creators/search`, `creator` via `/v2/users/{username}/search?order=latest|top`, `niches` via `/v2/niches/search`, and `niche` via `/v2/niches/{id}/gifs?order=hot|latest|top` with `X-Session-Id` + `429` preview/search fallback), `/gif`, and Range-supporting `/stream` proxying. Created for Docker container and Next.js backend integration.
