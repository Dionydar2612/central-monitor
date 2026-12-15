#!/bin/bash
# start fake ssh + backend on a fresh DB
set -e
H="$(cd "$(dirname "$0")" && pwd)"; DM="$H/.."
pkill -f "fakessh.js" 2>/dev/null || true; pkill -f "dist/src/main.js" 2>/dev/null || true; sleep 0.5
rm -rf "$H/db" "$H/docker-state" "$H/commands.log" "$H/docker.log" "$H/home"; mkdir -p "$H/db" "$H/home"
python3 - "$DM/prisma/migrations" "$H/db/test.db" <<'PY'
import sqlite3, sys, os
d, db = sys.argv[1], sys.argv[2]
c = sqlite3.connect(db)
for m in sorted(os.listdir(d)):
    f = os.path.join(d, m, 'migration.sql')
    if os.path.exists(f): c.executescript(open(f).read())
c.execute("INSERT INTO User (email, displayName, role, centralUsername, updatedAt) VALUES ('admin@x','Admin','ADMIN','admin',datetime('now'))")
c.execute("INSERT INTO User (email, displayName, role, centralUsername, updatedAt) VALUES ('staff@x','Staff','STAFF','staff',datetime('now'))")
c.execute("INSERT INTO User (email, displayName, role, centralUsername, updatedAt) VALUES ('staff2@x','Staff2','STAFF','staff2',datetime('now'))")
c.commit()
PY
cd "$H"; DM="$DM" nohup node fakessh.js 2222 > "$H/fakessh.out" 2>&1 &
cd "$DM"
DATABASE_URL="file:$H/db/test.db" SESSION_SECRET=testsecret SSH_KEY_ENCRYPTION_SECRET=enc PORT=3999 WEB_ROOT=/nonexistent \
  DEPLOY_USE_CENTRAL_KEY=0 IMAGE_IMPORT_MAX_MB=5 IMAGE_IMPORT_TMP="$H/uploads" nohup node dist/src/main.js > "$H/backend.out" 2>&1 &
for i in $(seq 1 40); do curl -s localhost:3999/targets >/dev/null 2>&1 && break; sleep 0.25; done
echo started
