# อัปเดตเครื่อง central ที่ออกอินเทอร์เน็ตไม่ได้ (ชุดอัปเดต offline)

เครื่องที่มีเน็ต (central หลักบน WSL) ทำ `cm-update` ตามปกติ -> หลัง build เสร็จจะได้ **โฟลเดอร์ชุดอัปเดต offline** ทุกครั้ง
ในโฟลเดอร์มี **เฉพาะ image ที่เปลี่ยน** และ **แยกไฟล์ละ 1 image** (ไม่รวมกัน) + `README.txt` บอกว่าอัปเดตตัวไหน

## 1. เครื่องที่มีเน็ต

| คำสั่ง | ผล |
|---|---|
| `cm-update` | ถามก่อนเริ่มว่า "ทำชุดอัปเดต offline (cm-offline) ด้วยไหม? [y/N]" -> ดึงโค้ด + build + restart (+ ทำชุด offline ถ้าตอบ y) |
| `cm-update --with-export` | ทำชุด offline โดยไม่ถาม |
| `cm-update --rebuild` | build ใหม่แม้ไม่มีโค้ดใหม่ (ถามเรื่องชุด offline เหมือนกัน) |
| `cm-update --export` | ทำชุด offline จาก image ที่มีอยู่ตอนนี้อย่างเดียว |
| `cm-update --no-export` | อัปเดตโดยไม่ทำชุด offline (ไม่ถาม) · รันแบบไม่มีจอ (cron) = ไม่ทำ |
| `bash scripts/export-offline.sh --all` | ใส่ทุก image (ไม่ดูว่าเปลี่ยนไหม) เช่น เครื่องปลายทางข้ามการอัปเดตไปหลายรอบ |
| `bash scripts/export-offline.sh --with-base` | ทุก image + image สำเร็จรูป (OpenSearch / OTel / Prometheus ...) สำหรับเครื่องใหม่ (ใหญ่มาก) |

ผลลัพธ์: `dist/cm-offline-<วันเวลา>-<commit>/` (เก็บ 3 ชุดล่าสุด)

| ไฟล์ | image | มีเมื่อ | ใช้ทำอะไร |
|---|---|---|---|
| `central-api.tar.gz` | central-monitor-central-api:latest | image เปลี่ยน | หน้าเว็บ + API |
| `central-puller.tar.gz` | central-monitor-puller:local | image เปลี่ยน | ดึง metric / log / แจ้งเตือน / User Analytics |
| `deploy-manager.tar.gz` | central-deploy-manager:local | image เปลี่ยน | Deploy Manager (8091) |
| `src.tar.gz` | - | ทุกครั้ง | โค้ด / compose / config ตัวอย่าง ของ commit นี้ |
| `offline-update.sh` | - | ทุกครั้ง | สคริปต์ติดตั้ง |
| `README.txt` | - | ทุกครั้ง | สรุปว่าชุดนี้อัปเดต image ตัวไหน |

"เปลี่ยน" = image ID ต่างจากชุดที่ส่งออกครั้งก่อน (จำไว้ใน `data/state/export-images.txt`)
ไม่มี image เปลี่ยน -> ชุดนั้นมีแค่โค้ด (README บอก "image ที่อัปเดต: ไม่มี")

สร้างเสร็จแล้ว**ย้ายไปที่ Downloads ของ Windows ให้เอง** (บน WSL) เช่น `C:\Users\saknarin.i\Downloads\cm-offline-<วันเวลา>-<commit>\`
(ระบุที่อื่น: `CM_EXPORT_MOVE_TO=/mnt/d/offline` · ไม่ย้าย: `CM_EXPORT_MOVE_TO=none` ใน `docker/.env` · ที่ Downloads ไม่ลบชุดเก่าให้)

เปลี่ยนที่เก็บใน `docker/.env` เช่น Downloads ของ Windows: `CM_EXPORT_DIR=/mnt/c/Users/saknarin.i/Downloads/cm-offline` · จำนวนชุดที่เก็บ `CM_EXPORT_KEEP=3`

## 2. เครื่องที่ออกเน็ตไม่ได้

คัดลอก **ทั้งโฟลเดอร์** `cm-offline-<วันเวลา>-<commit>` ไปเครื่องปลายทาง แล้ว:

```
cat cm-offline-<วันเวลา>-<commit>/README.txt
bash cm-offline-<วันเวลา>-<commit>/offline-update.sh            # หาโฟลเดอร์โปรเจกต์เองจาก container central-api
# หรือ: bash .../offline-update.sh --dir /home/<user>/central-monitor
```

ทำอะไรบ้าง: สำรอง `puller.yaml` / `.env` / image เดิมเฉพาะตัวที่จะอัปเดต -> `data/state/update-backup/<เวลา>-offline/`
· วางโค้ดใหม่ (ไม่แตะ puller.yaml / .env / keys / data) · `docker load` ทีละไฟล์ · `install.sh --keep` แบบไม่ build

**ติดตั้งทุกชุดตามลำดับ** (ชุดถัดไปมีแค่ image ที่เปลี่ยนจากชุดก่อน) ถ้าข้ามชุด ให้เครื่องต้นทางทำ `--all`
**อย่ารัน `cm-update` บนเครื่องที่ออกเน็ตไม่ได้** (ดึงโค้ดไม่ได้ และจะพยายาม build)

## 3. ย้อนกลับ

```
docker load -i <โปรเจกต์>/data/state/update-backup/<เวลา>-offline/<ชื่อ>.tar
```
แล้วติดตั้งชุด offline ก่อนหน้าซ้ำ เพื่อให้โค้ดตรงกับ image
