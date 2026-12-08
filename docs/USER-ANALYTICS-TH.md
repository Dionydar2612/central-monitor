# User Analytics (Deploy Manager > User Analytics)

สถิติการค้นหาของผู้ใช้แอป Intellex จาก **Nginx access log** ที่ส่งมาไว้บนเครื่อง central
เปิดได้เฉพาะ **ADMIN** ของ Deploy Manager (ตรวจสิทธิ์ที่ backend ทุก endpoint)

## ภาพรวมการทำงาน

```
แอป Intellex (nginx) --ส่ง log--> เครื่อง central: <SEARCH_LOG_HOST_DIR>/intellex_access.log
                                        │ mount อ่านอย่างเดียว -> /search-logs
                                        ▼
central-deploy-manager (ทุก SEARCH_SYNC_INTERVAL_MINUTES นาที หรือกด "ซิงก์ตอนนี้")
  1. อ่านไฟล์ต่อจาก checkpoint (inode + byte offset) ไม่อ่านทั้งไฟล์ซ้ำ
  2. คัดเฉพาะ endpoint ค้นหา -> แยกส่วน -> SearchEvent (raw)      กันซ้ำด้วย sha1 ของบรรทัด
  3. สรุปรายวันจาก raw (ลบของวันนั้นแล้วคำนวณใหม่ -> รันซ้ำไม่นับซ้ำ) + ตรวจว่ายอดตรงกับ raw
  4. สรุปรายเดือนจากตารางรายวัน (ไม่ต้องมี raw)
  5. ลบ raw ที่เก่ากว่า SEARCH_RAW_RETENTION_DAYS เฉพาะวันที่ตรวจผ่านและสรุปเดือนแล้ว
  6. หน้าเว็บอ่านจากตารางสรุปเท่านั้น
```

## ข้อมูลจาก log จริง (intellex_access.log)

- รูปแบบ nginx `combined`: `IP - - [เวลา UTC] "GET /api/... HTTP/1.1" status bytes "referer" "user-agent"`
- **ไม่มีข้อมูลผู้ใช้** -> นับผู้ใช้ตาม IP และแสดงป้าย **ประมาณการจาก IP** ทุกที่
  (หลายคนหลัง NAT เดียวกันจะรวมเป็นคนเดียว · คนเดียวหลาย IP จะแยกเป็นหลายคน)
- **ไม่มีจำนวนผลลัพธ์** -> แยก "เจอ" กับ "ไม่เจอ" ไม่ได้: 200 / 304 = **สำเร็จ** (ตอบสำเร็จ ไม่ทราบจำนวนผล) ·
  5xx และ 4xx อื่น = **Error** · 401 / 403 / 429 = **ถูกปฏิเสธ** (เช่น โควตาหมด)
- `jid` = เลขทะเบียนนิติบุคคล 13 หลัก (ไม่ใช่รหัสผู้ใช้) เก็บไว้ใน raw เท่านั้น ไม่แสดงในหน้าเว็บ

### endpoint ที่นับ (แก้ได้ด้วย `SEARCH_ENDPOINT_RULES`)

| หมวด | endpoint | ประเภท |
|---|---|---|
| บริษัท | `/api/company/search-juristicpersoninfo` (q) | ค้นหา |
| บุคคล | `/api/people/search-personinfo` (q) | ค้นหา |
| จัดซื้อจัดจ้าง | `/api/procurement/search` (q) | ค้นหา |
| ข่าว | `/api/news/search` (q) | ค้นหา |
| Sales leads | `/api/sales-leads/search` (q) | ค้นหา |
| Autocomplete บริษัท / บุคคล | `/api/company/search-suggest` (q) · `/api/people/search-suggest` (name) | ระหว่างพิมพ์ (นับแยก ไม่รวมในยอดค้นหา ไม่เก็บเป็นคำค้น) |

### ถ้าต้องการตัวตนจริง / ผลการค้นหาจริงในอนาคต

ให้แอปหรือ nginx เพิ่มช่องท้ายบรรทัดในรูป `user=<id> results=<จำนวน>` (เช่น nginx log `$upstream_http_x_search_user`
และ `$upstream_http_x_search_count` ที่แอปส่งมาใน response header) ตัวอ่านรองรับแล้ว:
มี `user=` -> ผู้ใช้ยืนยันแล้ว (VERIFIED) · `results=0` -> ไม่พบผล

## เปิดใช้

1. ใน `docker/.env` ตั้ง `SEARCH_LOG_HOST_DIR=/home/saknarin/log` (โฟลเดอร์ที่มี `intellex_access.log`)
2. `cm-update --rebuild` (สร้างตารางใหม่ให้เองตอนเริ่ม)
3. Deploy Manager > User Analytics > **ซิงก์ตอนนี้** (หรือรอรอบอัตโนมัติ 30 วินาทีหลังเริ่ม)
   รอบแรกอ่านทั้งไฟล์ (~800 MB) ใช้เวลาหลายนาที ระหว่างนั้นแถบด้านบนบอกจำนวนบรรทัดที่อ่านแล้ว

## ตั้งค่า (docker/.env)

| ตัวแปร | ค่าเริ่มต้น | ความหมาย |
|---|---|---|
| `SEARCH_LOG_HOST_DIR` | `data/search-logs` | โฟลเดอร์ log บนเครื่อง central |
| `SEARCH_LOG_FILES` | `intellex_access.log` | ชื่อไฟล์ (หลายไฟล์คั่นด้วย ,) |
| `SEARCH_RAW_RETENTION_DAYS` | 30 | เก็บ raw กี่วัน (สถิติเก็บถาวร) |
| `SEARCH_SYNC_INTERVAL_MINUTES` | 60 | ซิงก์ทุกกี่นาที (ต่ำสุด 5) |
| `SEARCH_ANALYTICS_ENABLED` | true | false = ไม่ซิงก์อัตโนมัติ |
| `SEARCH_ANALYTICS_TIMEZONE` | Asia/Bangkok | ใช้แบ่งวัน / เดือน |
| `SEARCH_ENDPOINT_RULES` | (ในโค้ด) | JSON `[{"path","category","kind":"search\|suggest","keywordParam"}]` |

## การกู้คืน / ความทนทาน

- container หยุดกลางรอบ -> รอบนั้นเป็น FAILED รอบถัดไปทำต่อจาก checkpoint (batch ที่บันทึกแล้วไม่หาย ไม่นับซ้ำ)
- สรุปวันไหนไม่ตรงกับ raw -> rollback วันนั้น รอบถือว่าไม่สำเร็จ และ **ไม่ลบ raw ของวันนั้น**
- ไฟล์ถูก rotate -> อ่านส่วนที่เหลือของไฟล์เดิม (ถ้ายังไม่ถูกบีบอัด) แล้วอ่านไฟล์ใหม่ · ไฟล์ถูกแทนที่ทั้งไฟล์ ->
  อ่านใหม่ตั้งแต่ต้น บรรทัดที่เคยนับแล้วถูกข้าม · วันที่ลบ raw ไปแล้วจะไม่รับเหตุการณ์ของวันนั้นอีก (กันนับซ้ำ)
- ไฟล์ `.gz` ไม่อ่าน: ถ้าไฟล์ถูกบีบอัดก่อนอ่านทัน ส่วนที่ค้างจะไม่ถูกนับ (แถบสถานะแจ้งเตือน)

## ตารางในฐานข้อมูล (SQLite ของ Deploy Manager, migration `20261208090000_search_analytics`)

`SearchEvent` (raw) · `DailyUserSummary` · `DailyUserKeywordSummary` · `DailyKeywordSummary` · `DailyCategorySummary` ·
`MonthlyUserSummary` · `MonthlyKeywordSummary` · `SearchDay` (สถานะต่อวัน) · `SearchLogCheckpoint` · `SearchSyncRun`

ปริมาณจาก log จริง: ~2.5 ล้านบรรทัดใน 10 เดือน ค้นหา ~500 ครั้ง/วัน (รวม autocomplete ~1,000) -> SQLite รับได้สบาย

## API (ADMIN เท่านั้น · ผ่าน `/api` ของพอร์ต 8091)

`GET /analytics/overview?from&to` · `GET /analytics/users?from&to&search&sort&page&pageSize` ·
`GET /analytics/users/:key` · `/users/:key/keywords` · `/users/:key/history` (raw ช่วง retention) ·
`GET /analytics/keywords/top` · `GET /analytics/daily` · `GET /analytics/monthly` · `GET /analytics/monthly/:YYYY-MM` ·
`GET /analytics/sync/status` · `POST /analytics/sync` · `GET /analytics/export/users` · `GET /analytics/export/monthly?month`
(ซิงก์เอง + export บันทึกใน Audit Log และ Activity log ของ Central)

## ทดสอบ

`cd deploy-manager && npm test` (Docker build รันให้ทุกครั้ง): parse / ถอด URL / จัดประเภท endpoint / สถานะ / ตัวตน /
normalize / เวลาไทย / กันซ้ำ / สรุปวัน-เดือนรันซ้ำได้ / retention ไม่เปลี่ยนสถิติ / สรุปไม่ตรงไม่ลบ / อ่านไฟล์ต่อ-rotate-truncate /
สิทธิ์ ADMIN / CSV กัน formula injection

## ย้อนกลับ

ปิด: `SEARCH_ANALYTICS_ENABLED=false` แล้ว `cm-update` (ตารางยังอยู่ ไม่กระทบส่วนอื่น)
ถอดออกทั้งหมด: กลับไป commit ก่อนหน้า แล้วลบตารางด้วย SQL `DROP TABLE` ทั้ง 10 ตารางข้างบน (backup volume `central-monitor_deploy-data` ก่อน)
