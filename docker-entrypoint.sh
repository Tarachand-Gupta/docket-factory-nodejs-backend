#!/bin/sh
set -e

# Apply any pending Prisma migrations against the configured DATABASE_URL.
# `migrate deploy` is the production-safe equivalent of `migrate dev` —
# it only applies existing migration files; it never generates new ones.
echo "[entrypoint] Running prisma migrate deploy…"
npx prisma migrate deploy

echo "[entrypoint] Starting Node server…"
exec "$@"
