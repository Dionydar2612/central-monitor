#!/bin/bash
set -e
cd /opt/intellex-deploy-manager

VERSION=$(date +%Y%m%d-%H%M%S)
PKG_NAME="intellex-deploy-manager-install-${VERSION}"
STAGE_DIR="/tmp/${PKG_NAME}"

rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR/backend" "$STAGE_DIR/frontend"

echo "--- copying backend source ---"
rsync -a \
  --exclude 'node_modules' \
  --exclude 'dist' \
  --exclude 'generated' \
  --exclude 'dev.db' \
  --exclude 'dev.db-*' \
  --exclude 'system-backups' \
  --exclude '.env' \
  --exclude 'frontend' \
  --exclude '.git' \
  ./ "$STAGE_DIR/backend/"

echo "--- copying frontend source ---"
rsync -a \
  --exclude 'node_modules' \
  --exclude 'dist' \
  --exclude '.env' \
  --exclude '.env.production' \
  --exclude '.env.local' \
  frontend/ "$STAGE_DIR/frontend/"

echo "--- writing env templates ---"
cat > "$STAGE_DIR/backend/.env.example" <<'ENVEOF'
DATABASE_URL="file:./dev.db"
SESSION_SECRET=changeme-generate-a-long-random-string
LOGIN_MAX_ATTEMPTS=5
LOGIN_LOCKOUT_MINUTES=15
PORT=3000
ENVEOF

echo "--- writing install.sh ---"
cat > "$STAGE_DIR/install.sh" <<'INSTALLEOF'
#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "=== Intellex Deploy Manager — install on this machine ==="
echo

command -v node >/dev/null || { echo "ERROR: ไม่พบ Node.js — ติดตั้ง Node.js 20+ ก่อน"; exit 1; }
command -v npm >/dev/null || { echo "ERROR: ไม่พบ npm"; exit 1; }

if ! command -v pnpm >/dev/null; then
  echo "ไม่พบ pnpm — กำลังติดตั้งแบบ global..."
  npm install -g pnpm
fi
if ! command -v pm2 >/dev/null; then
  echo "ไม่พบ pm2 — กำลังติดตั้งแบบ global..."
  npm install -g pm2
fi

echo
echo "--- [1/6] ติดตั้ง backend dependencies ---"
cd "$SCRIPT_DIR/backend"
pnpm install

if [ ! -f .env ]; then
  cp .env.example .env
  RANDOM_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
  sed -i "s#^SESSION_SECRET=.*#SESSION_SECRET=${RANDOM_SECRET}#" .env
  echo "สร้าง backend/.env พร้อม SESSION_SECRET แบบสุ่มใหม่แล้ว"
else
  echo "พบ backend/.env อยู่แล้ว — ใช้ค่าเดิม"
fi

echo
echo "--- [2/6] รัน database migration ---"
npx prisma migrate deploy
npx prisma generate

echo
echo "--- [3/6] seed local admin account เริ่มต้น ---"
npx prisma db seed || echo "หมายเหตุ: seed อาจรันไปแล้วก่อนหน้านี้ (ข้ามได้ถ้า admin มีอยู่แล้ว)"

echo
echo "--- [4/6] build backend ---"
pnpm run build

echo
echo "--- [5/6] ตั้งค่าและ build frontend ---"
cd "$SCRIPT_DIR/frontend"
if [ ! -f .env.production ]; then
  read -p "กรอก URL ของ backend API บนเครื่องนี้ (เช่น http://<staging-ip>:3000): " API_URL
  echo "VITE_API_BASE_URL=${API_URL}" > .env.production
fi
pnpm install
pnpm run build

echo
echo "--- [6/6] เริ่มรันด้วย pm2 ---"
cd "$SCRIPT_DIR"
pm2 delete intellex-backend 2>/dev/null || true
pm2 delete intellex-frontend 2>/dev/null || true
pm2 start backend/dist/main.js --name intellex-backend --cwd backend
pm2 serve frontend/dist 4173 --name intellex-frontend --spa
pm2 save

echo
echo "=== ติดตั้งเสร็จสิ้น ==="
echo "Backend  : pm2 process 'intellex-backend' (พอร์ตตาม backend/.env, ค่าเริ่มต้น 3000)"
echo "Frontend : pm2 process 'intellex-frontend' พอร์ต 4173"
echo "Login เริ่มต้น: admin@intellex.local / ChangeMe123!  <-- เปลี่ยนรหัสผ่านทันทีที่หน้า User Management หลัง login ครั้งแรก"
echo "คำสั่งที่มีประโยชน์: pm2 status | pm2 logs intellex-backend | pm2 logs intellex-frontend | pm2 restart intellex-backend"
INSTALLEOF
chmod +x "$STAGE_DIR/install.sh"

echo "--- writing README-INSTALL.md ---"
cat > "$STAGE_DIR/README-INSTALL.md" <<'READMEEOF'
# ติดตั้ง Intellex Deploy Manager บนเครื่องใหม่ (dev-staging)

## ขั้นตอน

1. คัดลอกไฟล์ tar.gz นี้ไปที่เครื่อง dev-staging เช่น:
   scp intellex-deploy-manager-install-*.tar.gz user@dev-staging:/opt/

2. บนเครื่อง dev-staging:
   cd /opt
   tar -xzf intellex-deploy-manager-install-*.tar.gz
   cd intellex-deploy-manager-install-*
   ./install.sh

   สคริปต์จะ:
   - ติดตั้ง pnpm/pm2 ถ้ายังไม่มี
   - ติดตั้ง dependency ของ backend + frontend
   - สร้าง backend/.env พร้อม SESSION_SECRET แบบสุ่มใหม่ (ถ้ายังไม่มีไฟล์นี้)
   - รัน prisma migrate deploy + generate (สร้าง dev.db ใหม่บนเครื่องนี้ ว่างเปล่า)
   - seed local admin เริ่มต้น: admin@intellex.local / ChangeMe123!
   - build backend และ frontend (ถามพอร์ต/URL ของ backend เพื่อฝังใน frontend build)
   - รันทั้งคู่ด้วย pm2 (intellex-backend พอร์ต 3000, intellex-frontend พอร์ต 4173)

3. เข้าเว็บที่ http://<staging-ip>:4173 แล้ว login ด้วย admin@intellex.local / ChangeMe123!
   - **เปลี่ยนรหัสผ่านทันที** ที่หน้า User Management
   - ไปหน้า Hosts เพื่อเพิ่ม target machine ของ staging เอง (ฐานข้อมูลเริ่มต้นใหม่ ไม่มีข้อมูลจาก dev ติดมา)
   - ไปหน้า My SSH Key เพื่อใส่ private key ต่อ target ที่เพิ่มไว้

## หมายเหตุ

- เครื่องนี้ต้องมี Node.js 20+ ติดตั้งไว้ก่อนแล้ว (install.sh ไม่ติดตั้ง Node.js ให้)
- ฐานข้อมูลเป็น SQLite ไฟล์เดียว (backend/dev.db) — ใช้เมนู "System Backup" ในเว็บเพื่อสำรอง/กู้คืนได้ทันทีหลังติดตั้ง
- ถ้าต้องรันซ้ำ (เช่นอัปเดตโค้ดใหม่): แพ็กไฟล์ install ใหม่จากเครื่อง dev อีกครั้ง แล้ว extract ทับ/คู่ขนาน จากนั้นรัน install.sh ซ้ำได้ (migrate/generate/seed เป็น idempotent, ปลอดภัยที่จะรันซ้ำ)
- ไฟล์นี้ไม่รวม dev.db / system-backups ของเครื่อง dev เดิมมาด้วยโดยตั้งใจ (ตามที่เลือกไว้ว่า staging เริ่มฐานข้อมูลใหม่)
READMEEOF

mkdir -p /opt/install-packages
tar -czf "/opt/install-packages/${PKG_NAME}.tar.gz" -C /tmp "$PKG_NAME"
rm -rf "$STAGE_DIR"

echo
echo "=== แพ็กเสร็จแล้ว ==="
ls -lh "/opt/install-packages/${PKG_NAME}.tar.gz"
echo
echo "ก็อปไฟล์นี้ไปเครื่อง dev-staging แล้ว extract + รัน install.sh ตาม README-INSTALL.md ที่แนบอยู่ในแพ็กเกจได้เลย"
