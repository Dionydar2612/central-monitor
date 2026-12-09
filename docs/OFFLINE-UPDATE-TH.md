# อัปเดตเครื่อง central ที่ออกอินเทอร์เน็ตไม่ได้ (ชุดอัปเดต offline)

เครื่องที่มีเน็ต (เช่น central หลักบน WSL) ทำ `cm-update` ตามปกติ -> หลัง build เสร็จจะได้ **ชุดอัปเดต offline 1 ไฟล์** ทุกครั้ง
นำไฟล์นั้นไปเครื่องที่ออกเน็ตไม่ได้ แล้วติดตั้งด้วยคำสั่งเดียว (ไม่ต้อง build / ไม่ต้องดึงอะไรจากเน็ต)

## 1. เครื่องที่มีเน็ต: ได้ไฟล์จาก cm-update

| คำสั่ง | ผล |
|---|---|
| `cm-update` | ดึงโค้ด + build + restart + ทำชุด offline (ขั้น 6/6) |
| `cm-update --rebuild` | build ใหม่ + ทำชุด offline แม้ไม่มีโค้ดใหม่ |
| `cm-update --export` | ทำชุด offline จาก image ที่มีอยู่ตอนนี้อย่างเดียว |
| `cm-update --no-export` | อัปเดตโดยไม่ทำชุด offline |
| `bash scripts/export-offline.sh --with-base` | ใส่ image สำเร็จรูป (OpenSearch / OTel / Prometheus ...) ด้วย สำหรับเครื่องที่ยังไม่เคยมี (ไฟล์ใหญ่มาก) |

ไฟล์: `dist/cm-offline-<วันเวลา>-<commit>.tar` ในโฟลเดอร์โปรเจกต์ (เก็บ 3 ชุดล่าสุด)
เปลี่ยนที่เก็บได้ใน `docker/.env` เช่นให้ไปอยู่ที่ Downloads ของ Windows โดยตรง:

```
CM_EXPORT_DIR=/mnt/c/Users/saknarin.i/Downloads/cm-offline
CM_EXPORT_KEEP=3
```

ข้างในไฟล์: `images.tar.gz` (central-api, central-puller, Deploy Manager ถ้ามี) · `src.tar.gz` (โค้ด commit เดียวกับ image) · `offline-update.sh` · `VERSION.txt`

## 2. เครื่องที่ออกเน็ตไม่ได้: ติดตั้ง

```
mkdir -p ~/cm-offline && cd ~/cm-offline
tar -xf /path/to/cm-offline-<วันเวลา>-<commit>.tar
cat VERSION.txt
bash offline-update.sh                 # หาโฟลเดอร์โปรเจกต์เองจาก container central-api
# หรือ: bash offline-update.sh --dir /home/<user>/central-monitor
```

ทำอะไรบ้าง: สำรอง `puller.yaml` / `.env` / image เดิม -> `data/state/update-backup/<เวลา>-offline/` · วางโค้ดใหม่ (ไม่แตะ puller.yaml / .env / keys / data)
· `docker load` · `install.sh --keep` แบบไม่ build (`CM_NO_BUILD=1`)

**อย่ารัน `cm-update` บนเครื่องที่ออกเน็ตไม่ได้** (ดึงโค้ดไม่ได้ และจะพยายาม build)

## 3. ย้อนกลับ

```
docker load -i <โปรเจกต์>/data/state/update-backup/<เวลา>-offline/images-before.tar
```
แล้วติดตั้งชุด offline ก่อนหน้าซ้ำ (`bash offline-update.sh` จากชุดเดิม) เพื่อให้โค้ดตรงกับ image
