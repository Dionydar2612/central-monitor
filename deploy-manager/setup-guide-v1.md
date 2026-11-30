# คู่มือเตรียมเครื่อง/ติดตั้ง — Web Operation Control System (v1 Pilot)

Stack ที่ใช้: **NestJS (Node.js/TypeScript) + React + SQLite (ผ่าน Prisma) + Redis**

เอกสารนี้แบ่งตาม 3 กลุ่มเครื่องที่เกี่ยวข้อง: (1) เครื่อง dev ของทีมพัฒนา, (2) control-plane server ที่รันตัวเว็บแอปนี้, (3) target machine ที่เป็นปลายทางถูกสั่ง operation

## 1. เครื่อง Dev ของทีมพัฒนา

ติดตั้งเครื่องมือต่อไปนี้ก่อนเริ่มเขียนโค้ด:

| เครื่องมือ | เวอร์ชันแนะนำ | ใช้ทำอะไร |
|---|---|---|
| Node.js | 22.x LTS (≥22.13) | รัน backend (NestJS) และ build frontend — จำเป็นเพราะ pnpm เวอร์ชันปัจจุบันต้องการ Node ≥22.13 |
| pnpm หรือ npm | pnpm 9.x | package manager |
| Git | ล่าสุด | version control |
| Docker Desktop / Docker Engine | ล่าสุด | รัน Redis ตอน dev, และทดสอบ target machine จำลอง |
| Prisma CLI | ตาม package.json | migrate/generate schema จาก DB |
| VS Code (แนะนำ) | ล่าสุด | พร้อม extension: ESLint, Prisma, Docker |

คำสั่งเริ่มต้น (ตัวอย่าง):

```bash
# ตรวจสอบเวอร์ชัน
node -v
npm -v
docker -v

# ติดตั้ง pnpm ถ้ายังไม่มี
npm install -g pnpm

# ติดตั้ง NestJS CLI
pnpm add -g @nestjs/cli
```

### โครงสร้าง Repo ที่แนะนำ

```
project-root/
├── backend/          # NestJS API
├── frontend/          # React app
├── docs/              # requirement spec, setup guide (ไฟล์นี้)
└── docker-compose.dev.yml   # Redis สำหรับ dev
```

### Redis สำหรับ local dev

```yaml
# docker-compose.dev.yml
services:
  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"
```

## 2. Control-plane Server (เครื่องที่รันเว็บแอปนี้จริงสำหรับ Pilot)

- OS: Linux (Ubuntu 22.04 แนะนำ) หรือ Windows Server ก็ได้ถ้าทีมถนัดกว่า
- ติดตั้ง Node.js 22.x LTS (ผ่าน NodeSource: `curl -fsSL https://deb.nodesource.com/setup_22.x | bash -` แล้ว `apt-get install -y nodejs`), Redis (หรือชี้ไปยัง Redis instance ที่มีอยู่แล้ว)
- เปิด outbound port 22 (SSH) ให้ server นี้ต่อไปยัง target machine ทุกเครื่องที่จะบริหารจัดการได้
- เตรียม path สำหรับเก็บไฟล์ของระบบเอง (แยกจาก path ของ target machine):
  - ไฟล์ SQLite database
  - backup version ของ docker-compose.yml/.env ที่ staff แก้ไข (ตาม spec ข้อ 5.2)
  - ไฟล์ source ที่ staff อัปโหลดก่อนส่งไป build (ชั่วคราว)
- ตั้งค่า reverse proxy (Nginx) หน้าเว็บ พร้อม HTTPS (จำเป็นเพราะมีการ login ผ่าน Microsoft 365 และส่ง SSH key)

## 3. Target Machine (เครื่องปลายทางที่ถูกสั่ง operation)

แต่ละเครื่องที่จะให้ระบบนี้บริหารจัดการได้ต้องเตรียม:

- Docker + Docker Compose ติดตั้งแล้ว
- วาง `build_web_images.sh` (หรือ script เทียบเท่าของแต่ละ service) ไว้ในตำแหน่งที่ทราบ path แน่นอน
- โฟลเดอร์ config ถาวรตามที่ script อ้างอิง (เช่น `tqinsight_web_be`, `tqinsight_web_fe`) ต้องมีอยู่แล้วพร้อมไฟล์ `.env`, `Dockerfile`, `ecosystem.config.js`
- เปิด SSH server (`sshd`) และเตรียมกลไกรับ public key ของแต่ละ user เข้า `authorized_keys` (ระบบจะ generate keypair ต่อ user ตาม spec ข้อ 3 — ต้องมีขั้นตอน/API ฝั่ง target ให้ควบคุม authorized_keys ได้ ไม่ใช่แก้มือทุกครั้ง)
- Admin ต้องรู้ path ที่แน่นอนของ `docker-compose.yml` และ log folder ของแต่ละ service บนเครื่องนี้ เพื่อกรอกตั้งค่าในระบบ (ตาม spec ข้อ 5.2 และ 5.6)
- สำหรับ pilot: เตรียมอย่างน้อย 1 เครื่อง dev ที่เข้าเงื่อนไขข้างต้นครบ เพื่อใช้ทดสอบ end-to-end

## 4. Microsoft Entra ID App Registration (สำหรับ Login)

ต้องให้ผู้ดูแล Microsoft 365/Entra ID ขององค์กรทำขั้นตอนนี้ก่อนระบบ login ได้:

1. ไปที่ **Microsoft Entra ID > App registrations > New registration**
2. ตั้งชื่อ app (เช่น `TQ Ops Control System`)
3. Redirect URI: ใส่ URL ของ control-plane server เช่น `https://<domain>/auth/callback`
4. หลังสร้างเสร็จ เก็บค่า 3 ตัวนี้ไว้ (จะใช้เป็น environment variable):
   - `Application (client) ID`
   - `Directory (tenant) ID`
   - สร้าง `Client secret` ใหม่ใน **Certificates & secrets** แล้วเก็บค่าไว้ (แสดงครั้งเดียว)
5. ตั้งค่า **API permissions**: อย่างน้อย `openid`, `profile`, `email`, `User.Read`
6. ถ้าต้องการ enforce MFA ผ่าน Conditional Access ตาม spec ข้อ 2 ต้องตั้งค่าเพิ่มในฝั่ง Entra ID Conditional Access policy แยกต่างหาก (ไม่ใช่ config ในแอปเรา)

## 5. Environment Variables ที่ต้องเตรียมไว้ล่วงหน้า

```
# Auth (Microsoft Entra ID) - จำเป็นเฉพาะถ้าจะเปิด login ผ่าน M365
AZURE_TENANT_ID=
AZURE_CLIENT_ID=
AZURE_CLIENT_SECRET=
AZURE_REDIRECT_URI=

# Auth (Local login) - เปิดใช้งานคู่ขนานได้ตั้งแต่ v0.1 ไม่ต้องรอ Entra ID
PASSWORD_HASH_SALT_ROUNDS=12
LOGIN_MAX_ATTEMPTS=5
LOGIN_LOCKOUT_MINUTES=15

# Database
DATABASE_URL=file:./data/app.db

# Redis
REDIS_HOST=
REDIS_PORT=6379

# App
APP_BASE_URL=
SESSION_SECRET=

# Storage paths
COMPOSE_BACKUP_DIR=
UPLOAD_TEMP_DIR=
```

## 6. Checklist ก่อนเริ่มเขียนโค้ด

- [ ] เครื่อง dev ติดตั้งครบตามข้อ 1
- [ ] มี target machine อย่างน้อย 1 เครื่องพร้อมทดสอบ (ข้อ 3)
- [ ] Entra ID app registration เสร็จ ได้ client ID/secret/tenant ID แล้ว (ข้อ 4) — ไม่ blocking การเริ่มเขียนโค้ด เพราะมี local login คู่ขนานให้ทดสอบระบบได้ก่อน แต่ต้องมีก่อน pilot จริงกับผู้ใช้งาน
- [ ] Redis รันอยู่ (local หรือ dev server)
- [ ] ตกลง path ที่แน่นอนของ SQLite file, backup dir, upload temp dir
- [ ] ยืนยันสิทธิ์ SSH เข้า target machine จาก control-plane server ได้จริง (ทดสอบด้วย key คู่ทดสอบก่อน)
