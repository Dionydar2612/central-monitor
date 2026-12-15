# Intellex Deploy Manager ใน Central Monitor

เว็บจัดการ build / docker compose up-down / config / log ของเครื่องปลายทางผ่าน SSH
รันเป็น 2 container ข้าง Central Monitor และเปิดจากการ์ด **Deploy Manager ↗** ในหน้า Settings

| ส่วน | ค่า |
|---|---|
| โค้ด | `deploy-manager/` (NestJS + Prisma/SQLite · React/Vite) |
| container | `central-deploy-manager` ตัวเดียว (หน้าเว็บ + API ที่ `/api`) |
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

## ฟีเจอร์ตามเอกสารส่งมอบ v1.1 - v1.7

| เวอร์ชัน | เมนู | ทำอะไร |
|---|---|---|
| 1.1 | **Services** | admin ตั้ง service ต่อเครื่อง (คำสั่ง start / stop / restart / status คงที่ · systemd / pm2 / docker / script ใดก็ได้) · Staff กดสั่ง + CM ticket · status: exit 0 = running, อื่น = stopped, ไม่ตั้ง / sudo หรือ SSH ล้ม = unknown · 1 action ต่อ service |
| 1.1 | **Scripts** | admin ลงทะเบียน script (absolute path · working dir · sudo · timeout นาที) · รันแบบ job ดู log ระหว่างรัน + ประวัติ · ไม่รับ parameter · 1 run ต่อ script · log เก็บท้ายสุด 1,000,000 ตัวอักษร · backend เริ่มใหม่ = job ค้างเป็น failed |
| 1.1 | Container / Images | เครื่องที่ไม่มี compose ขึ้น "เครื่องนี้ไม่ได้ตั้งค่า docker compose" แทน error · หน้า Hosts แสดง compose / จำนวน service / script |
| 1.2 | **Audit Log** | การแก้ไฟล์บันทึก path · backup อยู่ไหน · ขนาด + sha256 ก่อน / หลัง (`(content unchanged)` ถ้าเหมือนเดิม) · backup ไม่สำเร็จ = **ไม่เขียนทับ** · บันทึกการแก้ Hosts / Log Folders / Build Profiles / ไฟล์ config / SSH key ด้วย · กรองประเภท / operation / เครื่อง / ผล / วันที่ (เวลาไทย) / ผู้ทำ / ค้นข้อความ · หน้าละ 100 · Export CSV (สูงสุด 10,000 · Excel ภาษาไทยได้) |
| 1.3 | Services / Scripts | ปุ่ม **Config** ต่อ service / script (editor + auto-backup + rollback + audit ชุดเดียวกับ compose) · admin: **จัดการไฟล์ (admin)** ใน editor หรือหน้า Config Files (เลือก Compose service / Service / Script) |
| 1.4 | **My SSH Keys** | ปุ่ม **ทดสอบการเชื่อมต่อ (SSH + sudo)** · ฟอร์ม **SSH user และ sudo ของเครื่องนี้** (ไม่ต้องวาง key ใหม่) · ข้อความบอกเครื่อง + วิธีแก้: รหัส sudo ผิด / ต้องใส่รหัส / requiretty / ไม่มีสิทธิ์ sudo / ต่อ SSH ไม่ได้ (ECONNREFUSED ...) / login ไม่ผ่าน แทน 500 |
| 1.5 | **Build / Import** | profile ประเภท **Import image สำเร็จรูป** (ชื่อ image ไม่มี tag) · แนบไฟล์ `docker save` (.tar / .tar.gz / .tgz, image เดียว) + tag -> docker load -> docker tag `<image>:<tag>` · แถบความคืบหน้า · เช็กพื้นที่ /tmp ก่อน · ลบไฟล์ชั่วคราวทั้งสองฝั่ง · audit `image.import` (ขนาด / sha256 / image ในไฟล์ / image id) · ขนาดสูงสุด `DEPLOY_IMAGE_IMPORT_MAX_MB` |
| 1.5.1 | My SSH Keys | ช่องรหัสไม่ให้ browser จำ / เติมให้เครื่องอื่น · ยืนยันชื่อเครื่อง + user@host ก่อนเปลี่ยนรหัส sudo · คอลัมน์แก้ไขล่าสุด · รองรับ PAM prompt ของตัวเอง (`Password for user@CORP.LOCAL:`) |
| 1.6 | My SSH Keys | SSH user ผูกกับ key ของผู้ใช้แต่ละคน (มีอยู่แล้ว) · รับ user แบบ domain (`.` `_` `-` `@`) ห้ามขึ้นต้นด้วย `-` · audit `sshkey.create / update / delete` (ไม่บันทึกรหัส) |
| 1.7 | Container Status | **Up ทั้งหมด** (`up -d --force-recreate` รายงาน running x/y + ตัวไม่ปกติ) · **Down ทั้งหมด** (`docker compose down` ต้องพิมพ์ชื่อเครื่อง) · lock stack กับราย service · timeout stack 10 นาที / ราย service 5 นาที · ตรวจ exit code ของ docker compose |

สิทธิ์หน้า **Services** / **Scripts**: Central > User Management > สิทธิ์ Deploy Manager (ผู้ใช้เดิมต้องติ๊กเพิ่ม) · เพิ่ม / แก้ / ลบ service, script = admin เท่านั้น
ต่างจากเอกสารส่งมอบ: ผู้ใช้ / MS365 อยู่ที่ Central · เครื่องที่ผู้ใช้เห็นตาม Central > User Management · deploy ด้วย `cm-update --rebuild` (backend รัน migration `20261215090000_add_service_control_and_scripts`, `20261215100000_image_import` เอง)
ทดสอบ API โดยไม่ต้องมีเครื่องจริง: `deploy-manager/test-harness/` (SSH / sudo / docker จำลอง 91 กรณี)

## ค่าเพิ่มเติมใน docker/.env

- `DEPLOY_MANAGER_PORT` (ค่าเริ่มต้น 8091)
- `DEPLOY_MANAGER_BIND` ว่าง = ใช้ค่าเดียวกับ `CENTRAL_WEB_BIND`
- `DEPLOY_MANAGER_URL` ถ้าเข้าผ่าน reverse proxy / ชื่อโดเมน ให้ใส่ URL เต็ม การ์ดจะลิงก์ไปที่นี่แทน
- `DEPLOY_MANAGER_ORIGIN` origin ที่เบราว์เซอร์ใช้ (CORS) เช่น `http://172.25.16.148:8091`
- `DEPLOY_IMAGE_IMPORT_MAX_MB` ขนาดไฟล์ import image สูงสุด (ค่าเริ่มต้น 4096) ไฟล์พักอยู่ใน volume `/data/import-uploads`
- `CENTRAL_PUBLIC_URL` URL ของ Central สำหรับลิงก์จาก Deploy Manager (ว่าง = host เดียวกัน + `CENTRAL_WEB_PORT`)

## ข้อควรระวัง

- การ build ต้องดาวน์โหลดแพ็กเกจ npm (ต่างจากส่วนอื่นของ central) · compose ตั้ง `build.network: host` ไว้แล้ว
  ถ้าเครื่อง central ออกเน็ตไม่ได้ ให้ build image บนเครื่องที่ออกเน็ตได้ แล้ว `docker save` / `docker load`
  ชื่อ image `central-deploy-manager:local`
- ตั้ง `DEPLOY_MANAGER_ENABLED=0` + เอา profile ออก -> `cm-update` จะไม่ build / ไม่รัน Deploy Manager และการ์ดใน Settings จะซ่อน
- สำรองข้อมูล: backup volume `central-monitor_deploy-data`
