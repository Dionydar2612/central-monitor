# Requirement Spec: Web Operation Control System (v1 - Pilot / Dev Environment)

**เวอร์ชัน:** v1 (Pilot)
**Environment:** Dev เท่านั้น
**วันที่จัดทำ:** 30 กรกฎาคม 2569

## 1. ภาพรวมระบบ

ระบบเว็บสำหรับสั่งงาน operation กับ service/server ต่างๆ แทนการเข้า SSH ตรงของทีมงาน โดยรวมความสามารถ build image, จัดการ config, restart/compose service, ดู log และ monitor สถานะเครื่อง ไว้ในที่เดียว พร้อม audit trail ว่าใครสั่งอะไรไปบ้าง

ทุก operation ที่มีผลกระทบต่อระบบ (build, apply config, compose up/down, ลบ image) ต้องผ่านการอนุมัติจากระบบ **Change Management ภายนอก** มาก่อนแล้ว ระบบนี้มีหน้าที่บันทึกเลขที่ CM ticket ที่เกี่ยวข้องไว้ใน audit trail เท่านั้น ไม่ได้ทำ approval workflow เอง

## 2. Authentication & Authorization

- **Login**: รองรับ 2 วิธีคู่ขนานตั้งแต่ v0.1
  - **Microsoft 365 (Entra ID)** ผ่าน OIDC/OAuth2 (วิธีหลัก)
  - **Local login** (username/password เก็บในฐานข้อมูลของระบบเอง) — เปิดให้ทุก user ทั้ง staff/admin เลือกใช้ได้ ไม่จำกัดเฉพาะ break-glass
    - เก็บรหัสผ่านแบบ hash (bcrypt/argon2) ห้ามเก็บ plaintext เด็ดขาด
    - ต้องมี rate limit / lockout เมื่อ login ผิดติดต่อกันหลายครั้ง (ป้องกัน brute force เพราะไม่มี IdP ภายนอกช่วยกรอง)
    - Local account สร้าง/รีเซ็ตรหัสผ่านโดย admin เท่านั้นใน v1 (ยังไม่มี self-service reset ผ่านอีเมล)
    - **MFA ข้ามก่อนสำหรับ local account ใน v0.1** เนื่องจาก M365 account พึ่งพา Conditional Access ของ Entra ID จัดการ MFA ให้อยู่แล้ว แต่ local account ไม่มี IdP ภายนอกคอยคุม จึงต้อง implement MFA เอง (เช่น TOTP) ซึ่งเลื่อนไปเป็น v2 (ดูข้อ 7)
  - Role/permission ไม่ผูกกับวิธี login — user คนเดียวกันจะ login ด้วย M365 หรือ local ก็ใช้สิทธิ์ตาม role เดียวกันในระบบ
- **Role**: เก็บแยกในฐานข้อมูลของระบบเอง มี 2 ระดับสำหรับ v1
  - **Admin**: เพิ่ม/จัดการเครื่อง service, ตั้งค่า global policy, ตั้ง path config (docker-compose.yml, log folder ฯลฯ) ต่อ service/target
  - **Staff**: เข้าทำ operation เท่านั้น (build, แก้ compose file, up/down, ดู log/terminal/image) ห้ามเพิ่ม/จัดการเครื่อง service
- **Scope การเข้าถึงเครื่อง (v1)**: ทุก user (ทั้ง admin และ staff) เข้าถึงได้ทุกเครื่อง/ทุก service แบบ flat ไม่มีการแบ่งกลุ่ม
  - **ออกแบบเผื่ออนาคต**: โครงสร้างข้อมูลต้องรองรับการแบ่ง "user group" และ "server group" เพื่อจำกัดสิทธิ์แบบ scoped ในเวอร์ชันถัดไป โดยไม่ต้อง re-architecture
- **MFA**: ไม่ hardcode บังคับทุกคน แต่กำหนดผ่านหน้า **Global Policy** ว่า user group ใด/server group ใด ต้องบังคับ MFA หรือไม่

## 3. SSH Key Management

- แต่ละ user นำ private key ของตัวเองมาใส่ในระบบ (ระบบไม่ได้ generate ให้)
- **แยก key ต่อ target machine** — user 1 คนมีได้หลาย key ขึ้นกับว่าจะใช้เชื่อมต่อเครื่องไหน (ไม่ใช่ 1 user มีแค่ 1 key ใช้กับทุกเครื่อง)
- User ดู/เข้าถึง private key ของคนอื่นไม่ได้ (เห็นได้แค่ public key/fingerprint ของตัวเอง)
- ตั้งค่า sudo (none/nopasswd/password) คู่กับ SSH key ของแต่ละ (user, target) — ดูรายละเอียดในข้อ 5.3
- ใช้ key นี้เป็นช่องทางยิงคำสั่งไปยังเครื่อง target ที่ตรงกัน (build/compose/log/monitor) แทนการ login shell ตรง

## 4. Audit Trail

บันทึกทุกครั้งที่มีการสั่ง operation โดยเก็บอย่างน้อย:

| Field | รายละเอียด |
|---|---|
| ผู้สั่งงาน | user ที่ login (ระบุด้วยว่า login ผ่าน M365 หรือ local account) |
| ประเภท operation | build image / แก้ compose file / compose up-down / ลบ image / ดู log ฯลฯ |
| Target | เครื่อง/service ที่ถูกสั่ง |
| เวลา | timestamp ที่สั่งและเวลาที่จบงาน |
| ผลลัพธ์ | success / failed พร้อมสรุปเหตุผลถ้า fail |
| CM ticket | เลขที่ change management ที่อ้างอิง |

> หมายเหตุสำหรับ v2: ควรพิจารณาให้ audit log เป็นแบบ append-only/tamper-evident เพื่อกัน admin แก้ log ย้อนหลัง (ยังไม่บังคับใน v1)

## 5. Operation Execution Features

### 5.1 Build Docker Image

อิงจาก shell script ปัจจุบัน (`build_web_images.sh`) ที่มีอยู่แล้วที่ปลายทาง

- **Staff กรอกเฉพาะ**: อัปโหลดไฟล์ source code (`.zip` หรือ `.tar.gz`) และระบุ tag version
- **Admin ตั้งค่าล่วงหน้า**: WORKDIR, permanent config folder (`tqinsight_web_be`, `tqinsight_web_fe`), image name, ชื่อ Dockerfile — ใช้ค่า default ตามที่ script กำหนดไว้อยู่แล้ว
- Backend ยิงคำสั่งไปรัน script ผ่าน SSH (per-user key) บนเครื่อง target ที่เลือก
- **Concurrency lock**: จำกัด 1 build ต่อ 1 target ในเวลาเดียวกัน (แก้ปัญหา fixed-path `backend/`/`frontend/` ใน script ที่จะชนกันถ้ารันซ้อน)
- เก็บ stdout/stderr ทั้งหมดของการ build เป็น job log ของระบบเอง (ไม่พึ่งพาโฟลเดอร์ debug ที่ script ทิ้งไว้ เพราะจะถูกลบทับโดย run ถัดไป)
- แสดงผลลัพธ์ success/failed พร้อม exit code

### 5.2 Docker Compose File Management

- **Admin** ระบุ path ของ `docker-compose.yml` ต่อ service/target โดยตรง (field `composeFilePath` บน Target)
- **Staff** แก้ไขเนื้อหาไฟล์ได้อิสระผ่านหน้า Editor — **ไม่มีการ validate syntax** ใน v1
- ระบบ **auto-backup** ไฟล์เวอร์ชันก่อนหน้าทุกครั้งที่ staff กด save (เก็บแบบมี timestamp บนเครื่อง target เอง) เพื่อให้ revert ย้อนกลับเองได้ในภายหลังหากแก้พลาด
- **Config file ต่อ service** (เช่น `.env`, `ecosystem.config.js`, หรือไฟล์อื่นที่ admin กำหนดเพิ่มได้อิสระ) แยกจาก docker-compose.yml เพราะอยู่คนละโฟลเดอร์ต่อ service — admin ตั้ง config directory path + รายชื่อไฟล์ที่อนุญาตให้แก้ต่อ (target, service) จากนั้น staff เปิด popup editor แบบแยก tab ต่อไฟล์ แก้แล้ว save ได้ (auto-backup เหมือนกัน)

### 5.3 Terminal-like View (Read-only Monitoring)

- แสดงผลผ่าน tab ที่กำหนดตายตัวไว้ล่วงหน้า 5 tab: `htop`, `iotop`, `ps -ef`, `df -h`, `free -h`
- **Staff ดูได้อย่างเดียว พิมพ์คำสั่งเองไม่ได้**
- ข้อกำหนดทางเทคนิค (บังคับ): backend ต้องปิดช่องทาง input จาก client ไปยัง session ปลายทางอย่างเด็ดขาด ไม่ว่าจะ implement แบบ poll snapshot หรือ stream แบบ real-time — อนุญาตเฉพาะ output ทางเดียวเท่านั้น เพื่อป้องกันไม่ให้กลายเป็นช่องทาง shell เต็มรูปแบบ
- **Sudo ต่อ (user, target)**: บางคำสั่ง (เช่น `iotop`) ต้องใช้สิทธิ์ root เนื่องจากแต่ละ user อาจ login เข้า target ด้วย system account คนละตัว sudo mode/password จึงตั้งค่าคู่กับ SSH key ของแต่ละคนในหน้า "My SSH Key" (ข้อ 3) ไม่ใช่ตั้งรวมที่ระดับเครื่อง เลือกได้ 3 แบบ: ไม่ใช้ sudo / sudo แบบไม่ต้องใส่รหัส (NOPASSWD) / sudo แบบต้องใส่รหัส (เก็บรหัสผ่านแบบเข้ารหัสไว้ใช้ตอนรันคำสั่งเท่านั้น ไม่แสดงกลับออกมาที่ใครดูได้อีก)

### 5.4 Container Status

- แสดงเป็นตาราง (service, state, status, image, ports) ต่อ target ที่เลือก อ่านจาก `docker compose ps --format json` ของไฟล์ compose ที่ admin ตั้งไว้ (field `composeFilePath` บน Target)
- มีช่อง search/filter รายชื่อ service ในตาราง (client-side filter)
- คอลัมน์ขวาสุดมีปุ่ม Up/Down ต่อแถว (รวมกับข้อ 5.5 ในหน้าเดียวกัน)

### 5.5 Compose Up / Down (Force Recreate)

- ปุ่มกด พร้อม popup ยืนยันก่อนสั่งทุกครั้ง ต่อ service (ไม่ใช่ทั้ง stack)
- **Up**: `docker compose up -d --force-recreate <service>`
- **Down**: ตีความเป็น `docker compose stop <service>` ต่อ service เดียว (ของเดิมที่พูดถึง "ไม่มีตัวเลือกลบ volume" ยังเป็นจริงอยู่ เพราะ `stop` ไม่แตะ volume อยู่แล้ว)
- **Force-recreate**: หลังสั่ง up แล้ว container ไม่ขึ้น (state ไม่ใช่ `running`) หรือ status ขึ้น "restarting" ให้ถือว่า **failed**
- เมื่อ failed **ไม่ทำ auto-rollback** — ปล่อยให้ staff วินิจฉัยและแก้ไขเอง (ส่วนใหญ่เกิดจากแก้ compose file/.env/config ผิด) โดยใช้ container status (5.4) และ error log (5.6) ประกอบการแก้ปัญหา
- มี concurrency lock ต่อ (target, service) กันสั่งซ้อนกัน — **v1 เป็น in-memory lock ในตัว backend process เดียว** ยังไม่ใช่ Redis-based ตามที่ระบุใน stack เดิม ต้องอัปเกรดก่อนขยายเป็นหลาย instance

### 5.6 Error Log Viewer

- Admin ระบุ log folder path + filename prefix pattern ต่อ service (เช่น `web-frontend-yymmdd-hhmmss-xxxxx.log`)
- แสดง log แบบแบ่งหน้า/tail ไม่โหลดทั้งไฟล์ในครั้งเดียว
- Path ที่ระบุต้อง validate ป้องกัน path traversal โดยจำกัดอยู่ภายใน base path ที่ admin กำหนดเท่านั้น

### 5.7 Docker Image Management (View / Delete)

- แสดงรายการ image ต่อ service/target: ชื่อ, tag, เวลาที่ build, ขนาด, สถานะกำลังใช้งานหรือไม่
- **Staff ลบได้** (เป็นงาน operation ปกติ)
- เงื่อนไขการลบ (ต้องผ่านทั้งสองข้อ):
  1. **ไม่ได้ใช้งานอยู่** — ไม่มี container ใดอ้างอิงอยู่ (ทั้ง running และ stopped) **และ** ไม่ถูกอ้างอิงใน docker-compose.yml ปัจจุบันของ target นั้น
  2. **เก่ากว่า 3 เวอร์ชันล่าสุดของ service นั้น** — จัดอันดับตาม **เวลาที่ image ถูก build** (ไม่ใช้ตัวอักษรใน tag เพราะ staff กรอกอิสระไม่บังคับ format)
- **ลบทีละด้านได้อิสระ** — image `_be` และ `_fe` ของ tag เดียวกัน ไม่จำเป็นต้องลบพร้อมกัน
- Backend ต้อง re-validate เงื่อนไขทั้งสองข้อใหม่ตอนกดลบจริง (กัน race condition จาก list ที่ cache ไว้)
- Dangling/untagged image (`<none>`) **ไม่อยู่ใน scope v1** (เลื่อนไปพิจารณา v2)
- ทุกการลบต้องบันทึกลง audit trail

## 6. Non-Functional Requirements

- การยิงคำสั่งไปเครื่อง target ทั้งหมดต้องผ่านช่องทางที่ควบคุมได้ (SSH ด้วย per-user key) และจำกัดเฉพาะคำสั่ง/สคริปต์ที่ระบบกำหนดไว้ล่วงหน้าเท่านั้น ห้ามเปิดช่องให้รันคำสั่งอิสระ (สอดคล้องกับหลักการเดียวกับ Terminal-like View)
- ทุก operation ที่ใช้เวลาในการประมวลผล (build, apply config) ต้องมี job queue พร้อม concurrency lock ต่อ target/service เพื่อกันสั่งซ้อนกัน
- Action ที่มีผลเปลี่ยนแปลงสถานะระบบ (build, compose up/down, ลบ image, แก้ config) ต้องมี confirmation popup ก่อนดำเนินการทุกครั้ง
- ทุก operation ต้องบังคับกรอก/อ้างอิง CM ticket ก่อนสั่งงาน

## 7. Out of Scope สำหรับ v1 (เลื่อนไป v2)

- การแบ่งสิทธิ์แบบ user group / server group (v1 ยังเป็น flat access ทุกคนเข้าได้ทุกเครื่อง)
- MFA (TOTP) สำหรับ local account และ self-service password reset ผ่านอีเมล
- การ validate syntax ของ docker-compose.yml ก่อน apply
- Auto-rollback อัตโนมัติเมื่อ force-recreate failed
- ตัวเลือกลบ volume ตอนสั่ง down (`-v`)
- การลบ dangling/untagged image
- การ deploy ขึ้น production environment / HA ของตัวระบบเอง
- Audit log แบบ tamper-evident/immutable
- Approval workflow ภายในระบบเอง (ปัจจุบันพึ่งพาระบบ Change Management ภายนอก)
