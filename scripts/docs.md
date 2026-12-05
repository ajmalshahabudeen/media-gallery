# scripts/

Python background workers, media indexers, and CLI administration utilities.

## Files

- `scanner.py` — Multiprocessing filesystem media indexer writing file metadata to Redis and pushing preview jobs.
- `preview_generator.py` — Background daemon generating WebP image thumbnails and video hover sneak peeks into Redis.
- `make-admin.ts` — Bun CLI script to promote a user email to the `admin` role in SQLite.
- `redgifs_service.py` — Local `aiohttp` + CLI microservice built strictly on `scrazzz/redgifs` (`redgifs.aio.API`), supporting `/v2/auth/temporary` (`api.login()`) guest token caching, optional `X-Redgifs-Token` + `X-Redgifs-User-Agent` account session headers with automatic fallback, `/feed`, `/search`, `/gif`, and Range-supporting `/stream` proxying (avoiding `AsyncRedgifsAPI(session=...)` due to upstream `session is not isinstance(...)` check). Created for Docker container and Next.js backend integration.
