# prisma/

Prisma 7 SQLite database schema and generated client configuration.

## Files

- `schema.prisma` — SQLite Prisma schema defining Better Auth (`User` with `adultAccess` override, `Session`, `Account`, `Verification`), library folders (`MediaFolder`), favorites/saved collections (`FavoriteMedia`, `SaveFolder`, `SavedMedia`, `SavedMediaFolder` with `source`, `provider`, `isAdult`, `thumbnailUrl`, `remoteUrl`, and `metadataJson`), `AdultControlConfig` (global master toggle + scalable JSON provider map), and `SystemLog`. Updated by adding `AdultControlConfig`, per-user `adultAccess`, and adult content tagging on `FavoriteMedia`/`SavedMedia`.
