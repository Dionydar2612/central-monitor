# Intellex Deploy Manager ใน Central Monitor

เว็บจัดการ build / docker compose up-down / config / log ของเครื่องปลายทางผ่าน SSH
รันเป็น 2 container ข้าง Central Monitor และเปิดจากการ์ด **Deploy Manager ↗** ในหน้า Settings

| ส่วน | ค่า |
|---|---|
| โค้ด | `deploy-manager/` (NestJS + Prisma/SQLite · React/Vite) |
| container | `central-deploy-backend` (พอร์ตภายใน 3000) · `central-deploy-frontend` (nginx) |
| URL | `http://<central>:8091/` · `/api/` ส่งต่อไป backend |
| ข้อมูล | volume `central-monitor_deploy-data` (`/data/dev.db` + system-backups) |
| login | บัญชีของ Deploy Manager เอง แยกจาก Central Monitor |

## เปิดใช้

1. `cm-update` / install.sh เพิ่ม `deploy-manager` ใน `COMPOSE_PROFILES` ของ `docker/.env` ให้อัตโนมัติ
   (ไม่ต้องการ: ตั้ง `DEPLOY_MANAGER_ENABLED=0` แล้วเอา `deploy-manager` ออกจาก `COMPOSE_PROFILES`)
2. ตรวจว่ามี `DEPLOY_SESSION_SECRET` และ `DEPLOY_SSH_KEY_SECRET` (install.sh สร้างให้ ถ้าไม่มีให้รัน `openssl rand -hex 32` ใส่เอง)
   - **ห้ามเปลี่ยน `DEPLOY_SSH_KEY_SECRET` หลังใช้งานแล้ว** ไม่อย่างนั้น SSH key ที่เก็บไว้จะถอดรหัสไม่ได้
3. `cm-update --rebuild`
4. เปิด Settings -> การ์ด Deploy Manager -> login ครั้งแรก `admin@intellex.local` / `ChangeMe123!` แล้วเปลี่ยนรหัสทันที

## เชื่อมกับ Central Monitor

| เรื่อง | ทำงานยังไง |
|---|---|
| Hosts | เครื่อง Linux (SSH) ใน Central ขึ้นในหน้า Hosts เอง (ซิงก์เมื่อเปิดหน้าและผ่านไปเกิน 1 นาที หรือกด **ซิงก์ตอนนี้**) ชื่อ / IP / port / SSH user ตาม Central เสมอ · ป้าย **Central** · เครื่องที่ลบออกจาก Central แล้วขึ้น **ไม่พบใน Central** และลบได้ · เพิ่มเครื่องเองได้ที่ **+ เพิ่มเครื่องเอง** |
| SSH key | ใช้ key ของ Central (`keys/central_ed25519`) ให้อัตโนมัติ · ใครใส่ key ของตัวเองใน My SSH Key จะใช้ key นั้นแทน · ปิดได้ด้วย `DEPLOY_USE_CENTRAL_KEY=0` |
| Log Folders | เครื่องใหม่จาก Central ได้ Log Folders ตาม log path ที่ Central ดึงอยู่ · เครื่องเดิมเพิ่มได้จากปุ่ม **ตรวจเครื่อง** > เพิ่มทั้งหมด |
| ลิงก์ | Central: เลือกเครื่องใน WEB status -> **Deploy ↗** เปิด Deploy Manager ที่เครื่องนั้น (Container Status) · Deploy Manager: ปุ่ม **Central ↗** ในหน้า Hosts / **Central Monitor ↗** มุมขวาบน |
| Activity log | ทุกงาน (build / compose up-down / แก้ไฟล์ / ลบ image / user ...) ขึ้นใน Central > Status & Logs > Activity log เป็น `deploy.*` |
| แจ้งเตือน | งานที่ **ไม่สำเร็จ** ส่ง Teams ช่องเดียวกับ Central · เปิด / ปิดที่ Settings > Notifications หัวข้อ "Deploy Manager ไม่สำเร็จ" (ถ้าเคยกด Save การแจ้งเตือนไว้ก่อน ต้องติ๊กหัวข้อนี้เพิ่ม) |
| Login | แยกจาก Central (บัญชีของ Deploy Manager เอง) |

### ปุ่ม "ตรวจเครื่อง" (หน้า Hosts)

ต่อ SSH ไปอ่านอย่างเดียว แล้วบอก:
- SSH เข้าได้ไหม และเข้าด้วย user อะไร (ไม่ได้ = key ยังไม่อยู่ใน authorized_keys หรือ user ไม่ตรง)
- docker ใช้ได้ไหม (ไม่มีสิทธิ์ -> บอกคำสั่ง `usermod -aG docker`)
- docker compose ที่รันอยู่บนเครื่อง -> กด **ใช้ไฟล์นี้** แทนการพิมพ์ path
- log ที่ Central ดึงอยู่แต่ยังไม่อยู่ใน Log Folders

เครื่องที่เลือกล่าสุดจะถูกเลือกไว้ทุกหน้า (Terminal / Container / Images / Logs ...) ไม่ต้องเลือกซ้ำ

## ค่าเพิ่มเติมใน docker/.env

- `DEPLOY_MANAGER_PORT` (ค่าเริ่มต้น 8091)
- `DEPLOY_MANAGER_BIND` ว่าง = ใช้ค่าเดียวกับ `CENTRAL_WEB_BIND`
- `DEPLOY_MANAGER_URL` ถ้าเข้าผ่าน reverse proxy / ชื่อโดเมน ให้ใส่ URL เต็ม การ์ดจะลิงก์ไปที่นี่แทน
- `DEPLOY_MANAGER_ORIGIN` origin ที่เบราว์เซอร์ใช้ (CORS) เช่น `http://172.25.16.148:8091`
- `CENTRAL_PUBLIC_URL` URL ของ Central สำหรับลิงก์จาก Deploy Manager (ว่าง = host เดียวกัน + `CENTRAL_WEB_PORT`)

## ข้อควรระวัง

- การ build ต้องดาวน์โหลดแพ็กเกจ npm (ต่างจากส่วนอื่นของ central) · compose ตั้ง `build.network: host` ไว้แล้ว
  ถ้าเครื่อง central ออกเน็ตไม่ได้ ให้ build image บนเครื่องที่ออกเน็ตได้ แล้ว `docker save` / `docker load`
  ชื่อ image `central-deploy-backend:local` และ `central-deploy-frontend:local`
- ตั้ง `DEPLOY_MANAGER_ENABLED=0` + เอา profile ออก -> `cm-update` จะไม่ build / ไม่รัน Deploy Manager และการ์ดใน Settings จะซ่อน
- สำรองข้อมูล: backup volume `central-monitor_deploy-data`
