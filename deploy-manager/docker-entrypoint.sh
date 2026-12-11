#!/bin/sh
set -e

# migration ชื่อ 20261211090000_central_users (มีเฉพาะ commit 39dc7a0 · ชื่อจริง 20261211090000_central_users_key_choice)
#   ค้างเป็น failed -> ลบทิ้ง · สำเร็จแล้ว -> เปลี่ยนชื่อเป็นชื่อจริง (ไม่รันซ้ำ) · ไม่มีแถว / ฐานข้อมูลใหม่ = ไม่ทำอะไร
printf '%s\n' \
  "DELETE FROM \"_prisma_migrations\" WHERE migration_name = '20261211090000_central_users' AND finished_at IS NULL;" \
  "UPDATE \"_prisma_migrations\" SET migration_name = '20261211090000_central_users_key_choice' WHERE migration_name = '20261211090000_central_users';" \
  | npx prisma db execute --stdin >/dev/null 2>&1 || true

echo "Running prisma migrate deploy..."
npx prisma migrate deploy

echo "Seeding initial admin (idempotent — skipped if it already exists)..."
node prisma/seed-runner.js || true

echo "Starting backend..."
exec node dist/src/main.js
