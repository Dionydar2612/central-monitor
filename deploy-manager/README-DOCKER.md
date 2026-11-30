# รันด้วย Docker

## เตรียมตัว (ครั้งแรกเท่านั้น)

1. ต้องมี Docker + docker compose บนเครื่องนั้นแล้ว
2. คัดลอก `.env.docker.example` เป็น `.env` แล้วแก้ค่าให้ครบ:

       cp .env.docker.example .env
       vi .env

   - `SESSION_SECRET`, `SSH_KEY_ENCRYPTION_SECRET` — สุ่มค่าใหม่ทั้งคู่ (เช่น `openssl rand -hex 32`)
   - `FRONTEND_ORIGIN` — ต้องตรงกับ origin ที่ browser ใช้เปิดหน้าเว็บจริง (scheme+host+port)
     เป๊ะๆ เช่น `http://192.168.1.50:8080` ไม่ตรงจะโดน CORS บล็อก
   - `VITE_API_BASE_URL` — URL ที่ browser เข้าถึง backend ได้จริง เช่น `http://192.168.1.50:3000`
     ค่านี้ถูก "ฝัง" ไว้ในไฟล์ frontend ตอน build — เปลี่ยนทีหลังต้อง
     `docker compose build frontend` ใหม่เสมอ

## Build + รัน

    docker compose up -d --build

- backend: container `backend`, พอร์ต `${BACKEND_PORT:-3000}`
- frontend: container `frontend`, พอร์ต `${FRONTEND_PORT:-8080}`
- เข้าเว็บที่ `http://<host>:8080`

Container backend ตอนเริ่มทำงาน จะ:
1. รัน `prisma migrate deploy`
2. seed local admin เริ่มต้น (idempotent, ข้ามถ้ามีอยู่แล้ว): **admin@intellex.local / ChangeMe123!**
3. เริ่ม backend

**เปลี่ยนรหัสผ่าน admin ทันที** ที่หน้า User Management หลัง login ครั้งแรก

## ข้อมูล/การตั้งค่าทั้งหมดอยู่ที่ไหน

ฐานข้อมูล SQLite (`dev.db`) และโฟลเดอร์ `system-backups/` อยู่บน named volume `backend-data`
(mount ที่ `/data` ในตัว container) — ข้อมูลอยู่ต่อแม้ลบ/สร้าง container ใหม่ (ตราบใดที่ไม่ลบ volume)
ใช้เมนู "System Backup" ในเว็บเพื่อสำรอง/กู้คืนได้ตามปกติ

## คำสั่งที่ใช้บ่อย

    docker compose ps
    docker compose logs -f backend
    docker compose logs -f frontend
    docker compose restart backend
    docker compose down            # หยุด container (volume ยังอยู่)
    docker compose down -v         # หยุด + ลบ volume (ข้อมูลหายทั้งหมด — ระวัง)

## อัปเดตโค้ดใหม่

    docker compose up -d --build

(migrate/seed เป็น idempotent รันซ้ำได้ปลอดภัย)

## หมายเหตุทางเทคนิค (เผื่อต้องแก้ไขต่อในอนาคต)

- `docker-entrypoint.sh` เริ่ม backend ที่ `dist/src/main.js` (ไม่ใช่ `dist/main.js`) เพราะ
  prisma client ที่ import เข้ามาดึง `generated/` เข้าไปอยู่ใน tsc compile graph ด้วย ทำให้ output
  ถูก nest ไว้ใต้ `dist/src/...`
- seed ใช้ `prisma/seed-runner.js` (plain JS, ไม่ผ่าน ts-node) เพราะ raw `generated/prisma/client`
  ที่ prisma generate สร้างให้เป็น TypeScript source ยังไม่ถูก compile — ใช้ตัวที่ compile แล้วจาก
  `dist/generated/prisma/client` ตรงๆ แทน
- `PrismaService`/seed อ่าน path db จาก `process.env.DATABASE_URL` (ไม่ hardcode `file:./dev.db`
  อีกแล้ว) เพราะ container ตั้ง `DATABASE_URL=file:/data/dev.db` เพื่อให้ตรงกับ volume ที่ persist
- `docker-compose.yml` pin `logging.driver: json-file` ทั้งสอง service เพราะ Docker daemon บางเครื่อง
  อาจตั้ง default log driver เป็นอื่น (เช่น loki) ซึ่งทำให้ `docker compose logs` อ่านไม่ได้เลย
