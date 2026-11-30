#!/bin/sh
set -e

echo "Running prisma migrate deploy..."
npx prisma migrate deploy

echo "Seeding initial admin (idempotent — skipped if it already exists)..."
node prisma/seed-runner.js || true

echo "Starting backend..."
exec node dist/src/main.js
