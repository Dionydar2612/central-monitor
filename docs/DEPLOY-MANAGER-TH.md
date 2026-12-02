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

## Hosts: นำเข้าจาก Central Monitor

หน้า Hosts (admin) มีปุ่ม **นำเข้าจาก Central Monitor** แสดงเครื่อง Linux (SSH) ทั้งหมดใน Central พร้อมชื่อ / IP / port / SSH user
ติ๊กเลือกแล้วกดนำเข้า (เครื่องที่มีแล้ว ชื่อหรือ IP+port ซ้ำ จะข้ามให้) จากนั้นตั้ง Compose file path ต่อเอง

- นำเข้าแค่ข้อมูลเครื่อง ไม่ได้ใช้ SSH key ของ Central · แต่ละคนยังต้องใส่ key ของตัวเองใน My SSH Key
- SSH user ที่ได้มาเป็นบัญชีที่ Central ใช้เก็บ log ถ้า deploy ใช้บัญชีอื่น ให้ลบแล้วเพิ่มใหม่ หรือแก้ใน Central ก่อนนำเข้า
- Windows / cm-agent ไม่มี SSH จึงไม่แสดง
- เชื่อมกันด้วย `DEPLOY_CENTRAL_TOKEN` ใน docker/.env (install.sh สร้างให้) ผ่าน network ภายในของ docker

## ค่าเพิ่มเติมใน docker/.env

- `DEPLOY_MANAGER_PORT` (ค่าเริ่มต้น 8091)
- `DEPLOY_MANAGER_BIND` ว่าง = ใช้ค่าเดียวกับ `CENTRAL_WEB_BIND`
- `DEPLOY_MANAGER_URL` ถ้าเข้าผ่าน reverse proxy / ชื่อโดเมน ให้ใส่ URL เต็ม การ์ดจะลิงก์ไปที่นี่แทน
- `DEPLOY_MANAGER_ORIGIN` origin ที่เบราว์เซอร์ใช้ (CORS) เช่น `http://172.25.16.148:8091`

## ข้อควรระวัง

- การ build ต้องดาวน์โหลดแพ็กเกจ npm (ต่างจากส่วนอื่นของ central) · compose ตั้ง `build.network: host` ไว้แล้ว
  ถ้าเครื่อง central ออกเน็ตไม่ได้ ให้ build image บนเครื่องที่ออกเน็ตได้ แล้ว `docker save` / `docker load`
  ชื่อ image `central-deploy-backend:local` และ `central-deploy-frontend:local`
- ตั้ง `DEPLOY_MANAGER_ENABLED=0` + เอา profile ออก -> `cm-update` จะไม่ build / ไม่รัน Deploy Manager และการ์ดใน Settings จะซ่อน
- สำรองข้อมูล: backup volume `central-monitor_deploy-data`
