# User Management - ผู้ใช้เดียวกันทั้ง Central Monitor และ Deploy Manager

Settings > **User Management** (`/users` · admin เท่านั้น) เป็นที่จัดการผู้ใช้ที่เดียว
(หน้า User Management / MS365 Settings ใน Deploy Manager ถูกย้ายมาที่นี่)

## 1. ผู้ใช้ + สิทธิ์รายหน้า

| ช่อง | ความหมาย |
|---|---|
| Username / รหัสผ่าน | ใช้ login ได้ทั้ง Central (8090) และ Deploy Manager (8091) |
| ชื่อที่แสดง / อีเมล | แสดงในทั้งสองระบบ · อีเมลใช้ผูกกับผู้ใช้เดิมของ Deploy Manager (คง SSH key / ประวัติ build) |
| Role | viewer / operator / admin ของ Central · **admin = ทุกหน้าทั้งสองระบบ** และเป็น ADMIN ใน Deploy Manager |
| Central Monitor | หน้าที่เข้าได้: Dashboard · Events · Sensor · Apps & Web · Network & Security · NTP · User Analytics · Settings |
| Deploy Manager | หน้าที่เข้าได้: Build · Terminal · Container Status · Docker Images · Error Logs · Hosts · My SSH Keys · Config Files · Log Folders · Audit Log · System Backup |
| เครื่องที่เห็น | (ไม่ใช่ admin) ติ๊ก **กลุ่ม** = ทุกเครื่องในกลุ่มนั้น + กลุ่มย่อย + เครื่องที่ย้ายเข้ากลุ่มทีหลัง · ติ๊ก **รายเครื่อง** เพิ่มได้ · ไม่ติ๊กอะไร = ทุกเครื่อง |
| Login ด้วย Microsoft 365 | เปิด + อีเมลที่ผูก (เตรียมไว้ ยังไม่มีขั้นตอน login ด้วย MS365) |

- ไม่ได้ติ๊กหน้าใน Deploy Manager เลย = เข้า Deploy Manager ไม่ได้ (ไม่เห็นลิงก์ใน Central)
- หน้าที่ไม่มีสิทธิ์: ลิงก์ถูกซ่อน และเซิร์ฟเวอร์ปฏิเสธอีกชั้น (Central redirect ไปหน้าแรกที่เข้าได้ · Deploy Manager ตอบ 403)
- ผู้ใช้เดิม (ก่อนมีสิทธิ์รายหน้า): Central = ทุกหน้า ยกเว้น User Analytics · Deploy Manager = ไม่มี (admin ติ๊กให้)
- operator ยังทำได้เฉพาะสิ่งที่ role อนุญาต (เช่น Settings = เครื่อง + กฎแจ้งเตือน) สิทธิ์รายหน้าเป็นตัวกรองเพิ่มอีกชั้น
- บัญชี admin จาก `docker/.env` เข้าได้ทุกหน้าเสมอ (กู้ระบบ)
- เปลี่ยนสิทธิ์แล้ว: Central มีผลทันที · Deploy Manager มีผลเมื่อเปิด / รีเฟรชหน้า

### 1.1 เครื่องที่เห็น

- **Central**: Dashboard / Events / Sensor / Apps / Network / NTP / Settings (operator) แสดงเฉพาะเครื่องที่เห็น ตัวเลขรวม (ทั้งหมด / Down / เฉลี่ย CPU ...) และป้ายบนหัวนับเฉพาะเครื่องเหล่านั้น
  เรียกข้อมูลของเครื่องอื่นตรง ๆ (เช่น `?web=` / `/api/targets/<เครื่อง>/...`) = 403
- **Deploy Manager**: Hosts และทุกหน้าที่เลือกเครื่อง แสดงเฉพาะเครื่องที่เห็น · เรียกเครื่องอื่น = 403 · Audit Log แสดงเฉพาะงานของเครื่องเหล่านั้น
- เปลี่ยนแล้ว Central มีผลทันที · Deploy Manager มีผลเมื่อเปิด / รีเฟรชหน้า

## 2. เข้า Deploy Manager

| วิธี | ทำงานอย่างไร |
|---|---|
| ลิงก์จาก Central (Settings > Deploy Manager ↗ / Deploy ↗ ที่เครื่อง) | `/deploy/sso` สร้าง ticket ใช้ครั้งเดียว อายุ 60 วินาที (HMAC ด้วย `DEPLOY_CENTRAL_TOKEN`) -> Deploy Manager แลก ticket กับ central -> เข้าเป็นผู้ใช้เดียวกันทันที |
| เปิด 8091 ตรง ๆ | ปุ่ม **เข้าสู่ระบบผ่าน Central Monitor** หรือกรอก username / รหัสผ่านของ Central |

บัญชีเดิมของ Deploy Manager (อีเมล / รหัสเดิม) เลิกใช้ ผู้ใช้ที่อีเมลตรงกับอีเมลใน Central จะถูกผูกให้อัตโนมัติ (SSH key เดิมยังอยู่)
ต้องมี `DEPLOY_CENTRAL_TOKEN` ใน `docker/.env` (install.sh / cm-update สร้างให้) · Deploy Manager อยู่หลัง reverse proxy -> ตั้ง `DEPLOY_MANAGER_URL`

## 3. Deploy Manager: My SSH Keys / Config Files / Log Folders

- **My SSH Keys**: key ของแต่ละคนแยกตามเครื่อง · ใส่ key ต้องพิมพ์ **user บนเครื่อง** ที่ key นั้น login ก่อน (ไม่ใส่ = บันทึกไม่ได้)
  - ยังไม่มี key ของตัวเอง -> ใช้ key ของ Central (user ของเครื่องจาก Central / Hosts) ถ้าเปิด `DEPLOY_USE_CENTRAL_KEY`
  - ตาราง My SSH Keys และหน้า **Hosts** แสดง **Login เป็น** + **SSH Key** (ของฉัน / Central / ยังไม่มี) ของผู้ใช้คนนั้น
- **Config Files**: เครื่องมาจาก Central (Hosts) · ปุ่ม **ดึงจาก compose** (อัตโนมัติเมื่อยังว่าง) อ่าน `docker compose config`
  ของ compose ที่เลือกในหน้า Hosts -> ทุก service: ไฟล์ compose + `.env` ของโปรเจกต์ + `env_file` + ไฟล์ config ที่ bind mount (เพิ่มเฉพาะที่ยังไม่มี)
- **Log Folders**: ปุ่ม **เลือกโฟลเดอร์...** เปิดโฟลเดอร์บนเครื่องผ่าน SSH (key / user ของผู้ใช้ตาม My SSH Keys) คลิกเข้าโฟลเดอร์ / พิมพ์ path เอง /
  คลิกไฟล์ = ใช้ชื่อไฟล์เป็น pattern

## 4. Log การเข้าใช้

User Management > แท็บ **การเข้าใช้** (และ Events > Activity log):
login / logout ของ Central · `deploy.sso` เปิด Deploy Manager จาก Central · `deploy.login` (รหัสผ่าน / SSO / ไม่สำเร็จ)
· `deploy.view` เปิดหน้าไหน · `deploy.logout` · กรองตามระบบ / ผู้ใช้

## 5. ไฟล์ / API

| | |
|---|---|
| `data/state/users.json` | ผู้ใช้ + role + email / display_name / access / ms365 |
| `data/state/ms365.json` | ค่า Microsoft 365 (client secret ไม่ส่งกลับหน้าเว็บ) |
| `data/state/sso-used.json` | ticket SSO ที่ใช้แล้ว (กันใช้ซ้ำ) |
| `/api/users*` `/api/ms365` `/api/access-log` | admin |
| `/deploy/sso` | ผู้ใช้ที่มีสิทธิ์ Deploy Manager |
| `/api/internal/auth` `sso-redeem` `user` | Deploy Manager เท่านั้น (header `X-Central-Token`) |

ย้อนกลับ: `git revert` commit นี้ แล้ว `cm-update --rebuild` (users.json ช่องใหม่ถูกละเว้นโดยโค้ดเดิม · ตาราง SshKeyChoice ไม่กระทบ)
