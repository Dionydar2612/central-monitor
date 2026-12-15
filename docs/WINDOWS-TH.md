# เครื่อง Windows แบบไม่ลง agent (WinRM · อ่านอย่างเดียว)

central ดึงข้อมูลเองผ่าน **WinRM HTTPS (5986)** เข้า **JEA endpoint `CentralMonitor`** ด้วยบัญชี `cm-monitor` (ไม่ใช่ admin)
ซึ่งเรียกได้แค่ฟังก์ชันอ่าน `Get-CM*` 8 ตัว · บนเครื่อง Windows **ไม่มี service / scheduled task / agent** ของเรา (มีแค่ log วินิจฉัยเมื่อมีปัญหา ดู *Log บนเครื่อง*)
เครื่อง Windows ไม่ต้องต่อกลับไปหา central (เหมาะกับ network ที่ central → Windows ได้ทางเดียว)

ทุกอย่างทำจากหน้าเว็บ: **Settings > + Add target > ชนิดเครื่อง = Windows** (admin)

## 1. ขั้นตอน

Settings > **+ Add target** > ชนิดเครื่อง *Windows (WinRM · ไม่ลง agent)* > ใส่ชื่อ + Host (+ ไฟล์ log ในแท็บ **Log** ถ้ามี) > แท็บ **การเชื่อมต่อ** เลือกวิธีใดวิธีหนึ่ง
(ทั้งสองวิธีบันทึกเครื่องให้เอง · รหัสผ่านของ cm-monitor และใบรับรองระบบตั้งให้ **ไม่ต้องคัดลอกอะไร**)

**วิธีที่ 1: ติดตั้งจากหน้าเว็บ (ไม่ต้องไปที่เครื่อง)**
1. กรอก *Admin user / Admin password* ของเครื่อง Windows และ WinRM ที่เครื่องเปิดอยู่ (ปกติ 5985) > **ติดตั้งให้เครื่องนี้**
2. รอ ~1-3 นาที (หน้าเว็บแสดงขั้นตอน + log ของ setup) > เสร็จ · central เริ่มเก็บข้อมูลเอง
- รหัส admin ใช้ครั้งนั้นครั้งเดียว: ไม่บันทึกลงดิสก์ / log / puller.yaml
- ใช้บัญชี **Administrator** ของเครื่อง หรือ **domain admin** (local admin อื่นถูก UAC remote restriction บล็อกทาง network)
- IP ของ central เว้นว่างได้: ระบบดูจากการเชื่อมต่อจริงว่าเครื่อง Windows เห็น central เป็น IP อะไร
- ทำอย่างไร: puller เขียนชุดติดตั้งลง `C:\ProgramData\CentralMonitor-setup` (admin เท่านั้น) เริ่ม setup เป็น process แยก
  (setup restart WinRM) รอผล แล้วลบโฟลเดอร์ทิ้ง · thumbprint ได้จากผล setup ผ่านช่องทางที่ล็อกอินแล้ว

**วิธีที่ 2: ดาวน์โหลดแล้วดับเบิลคลิก (เมื่อ central ใช้บัญชี admin ของเครื่องไม่ได้)**
1. ใส่ *IP ของ central ที่เครื่อง Windows เห็น* > **Download ชุดติดตั้ง (.zip)**
2. คัดลอกไปเครื่อง Windows > แตก zip > ดับเบิลคลิก **`setup-cm-monitor.bat`** > จบ
- รหัสของ cm-monitor อยู่ใน `cm-monitor-config.txt` ของ zip (setup ลบออกจากไฟล์หลังใช้) · **ลบ zip ทิ้งหลังติดตั้ง**
- ใบรับรอง: central จำ thumbprint เองตอนล็อกอินสำเร็จครั้งแรก (trust on first use) แล้วตรวจทุกครั้งต่อไป
  (ดูค่าที่จำไว้ได้ใน *ตั้งค่าเอง (ขั้นสูง)* เทียบกับที่ setup แสดงได้)

ภายใน ~1 นาที CPU / RAM / Disk / Network ขึ้นในหน้าแรก · Service / Process / Event ขึ้นในรายละเอียดเครื่อง (ทุก 5 นาที)

เลือกไฟล์ log: แท็บ Log > **เลือกไฟล์...** เปิดดูโฟลเดอร์บนเครื่อง (module 1.1.7+ · ไม่เปิดไฟล์) ไฟล์ที่ขึ้น *ต้องเพิ่มใน LogPaths* = Save แล้วอัปเดตบนเครื่อง
เพิ่มโฟลเดอร์ log ทีหลัง: แก้แท็บ Log > ติดตั้งซ้ำ (วิธี 1 หรือ 2) หรือแก้ `LogPaths=` เองแล้วรัน `setup-cm-monitor.bat`
เปลี่ยนรหัส: ติดตั้งซ้ำด้วยวิธี 1 (ออกรหัสใหม่ให้) หรือ `reset-password-cm-monitor.bat` แล้วใส่รหัสใน *ตั้งค่าเอง (ขั้นสูง)*
ถอน: `remove-cm-monitor.bat` · ตรวจ: `check-cm-monitor.bat` (อ่านอย่างเดียว · บันทึกรายงานไว้ที่ `logs\check-*.log`) · รัน setup เองแบบเดิม (ไม่ใช้ zip จากหน้าเว็บ): กรอกรหัส + Thumbprint ที่ setup แสดงใน *ตั้งค่าเอง (ขั้นสูง)*

### ใช้บัญชีที่มีอยู่แล้ว (ไม่สร้าง user cm-monitor)

Settings > Edit เครื่อง > การเชื่อมต่อ > **บัญชีที่ central ใช้อ่านข้อมูล = ใช้บัญชีที่มีอยู่แล้ว** > ใส่ชื่อ (`svc-monitor` หรือ `DOMAIN\svc-monitor`) + รหัสผ่าน > บันทึก > ติดตั้ง (วิธี 1 หรือ 2)
- setup ไม่สร้าง / ไม่เปลี่ยนรหัส / ไม่ปิด logon ของบัญชีนั้น · ให้แค่สิทธิ์อ่าน (Performance Monitor Users, Event Log Readers, อ่านรายการ service, อ่านโฟลเดอร์ log) + เข้า endpoint CentralMonitor ที่เรียกได้แค่ Get-CM*
- บันทึกใน manifest ว่าเพิ่มอะไรให้ (`existing_account`, `groups_added`, `scm_ace`, `acl_dirs`) · โฟลเดอร์ที่บัญชีมีสิทธิ์ของตัวเองอยู่แล้วไม่แตะ
- ถอน (หน้าเว็บ / remove-cm-monitor.bat): เอาเฉพาะสิทธิ์ที่ setup เพิ่มออก **บัญชียังอยู่**
- เปลี่ยนรหัสของบัญชี (เช่นใน AD) แล้วต้องใส่รหัสใหม่ใน Settings ด้วย
- **ไม่แนะนำบัญชี admin**: central ต้องเก็บรหัสไว้ ถ้า central ถูกเจาะ ใช้รหัสนั้นเข้าเครื่องได้เต็มสิทธิ์ (ไม่ผ่าน endpoint ของเรา)

### อัปเดตบนเครื่อง (จากหน้าเว็บ ไม่ต้องไปที่เครื่อง)

เมื่อ central มี module รุ่นใหม่ (หลัง `cm-update --rebuild`) รายการเครื่องใน Settings แสดง `module 1.1.3 · มีรุ่น 1.1.4`
→ Edit เครื่อง > การเชื่อมต่อ > กรอก Admin user / password (ครั้งเดียว ไม่บันทึก) > **อัปเดตบนเครื่อง**
- central ส่ง `setup-cm-monitor.ps1` + `CentralMonitor.psm1` รุ่นที่มากับ central ไปรันทับ (แบบเดียวกับติดตั้งจากหน้าเว็บ)
- **รหัสของ cm-monitor / ใบรับรอง / listener / firewall คงเดิม** (ไม่มี `Password=` ใน config) · WinRM restart 1 ครั้ง · ~1-2 นาที
- เสร็จแล้ว central ปิด session เดิม (ที่ยังโหลด module เก่า) แล้วต่อใหม่ทันที
- ติดตั้งด้วย zip ก็อัปเดตจากหน้าเว็บได้ (หรือรัน `setup-cm-monitor.bat` ของ zip ใหม่บนเครื่อง)

### Services / Task Scheduler / Programs (รายละเอียดเครื่อง · เฉพาะ Windows · module 1.1.4+)

| แท็บ | แสดง | อ่านจาก (สิทธิ์ cm-monitor ไม่ใช่ admin) |
|---|---|---|
| Services | service ทั้งหมด: สถานะ, Start type (+Delayed), PID, บัญชีที่รัน, exe + arguments, คำอธิบาย · ตัวกรอง "Automatic แต่หยุดอยู่" | Service Control Manager + registry `HKLM\SYSTEM\CurrentControlSet\Services` |
| Task Scheduler | task: สถานะ, รอบล่าสุด + ผล (แปลรหัสเป็นข้อความ), รอบถัดไป, trigger, บัญชีที่รัน, คำสั่ง exe + arguments · ซ่อน task ของ Microsoft (ติ๊กดูได้) | COM `Schedule.Service` (อ่านอย่างเดียว) · task ที่ตั้งสิทธิ์ให้เฉพาะ admin จะไม่แสดง |
| Programs | process ทั้งหมด: CPU / RAM, path ของ exe, ชื่อโปรแกรม / ผู้ผลิต, service ที่อยู่ใน process นั้น, เวลาเริ่ม | `CentralMonitor.Native.<รุ่น>.dll` (ดูด้านล่าง) |

- ดึงสด **เมื่อเปิดแท็บเท่านั้น** (Services 1 นาที / Tasks 2 นาที / Programs 30 วิ ขณะเปิดอยู่) ไม่เก็บลงดิสก์ทั้งฝั่ง Windows และ central
- Task Scheduler ดูได้เฉพาะ operator ขึ้นไป (arguments ของคำสั่งอาจมีข้อมูลลับ)
- ไม่แสดง command line ของ process (ต้องเปิด process ด้วยสิทธิ์ admin) · เครื่องที่ module ยังเก่า: แท็บแจ้งให้กด **อัปเดตบนเครื่อง**

ตัวช่วย `CentralMonitor.Native.<รุ่น>.dll`: setup **คอมไพล์บนเครื่องนั้นเอง** จากซอร์ส C# ใน `setup-cm-monitor.ps1` (ไม่มีไฟล์ binary ส่งไป)
อยู่ในโฟลเดอร์ module (แก้ได้เฉพาะ admin) · เรียก Windows API แบบอ่านอย่างเดียวที่ไม่ต้องเปิด process:
`NtQuerySystemInformation` (รายการ process + CPU time + path ของ exe แบบเดียวกับ Task Manager) และ `EnumServicesStatusEx` (PID ของ service)
ผลพลอยได้: CPU ของ process ในแท็บ Processes / snapshot แม่นขึ้น (เดิมอ่าน CPU ของ process ระบบ / user อื่นไม่ได้)
คอมไพล์ไม่ได้ = setup เตือน แล้วทำงานต่อแบบเดิม (แท็บ Programs ไม่มี path ของ process ที่ไม่ใช่ของ cm-monitor)

### ถอนการติดตั้ง (ลบทุกอย่างที่เพิ่มบนเครื่อง)

- **จากหน้าเว็บ** (ติดตั้งด้วยวิธีไหนก็ได้): Settings > Edit เครื่อง > การเชื่อมต่อ > กรอก Admin user / password ด้านบน >
  **ถอนการติดตั้งออกจากเครื่อง** (ติ๊ก "ลบเครื่องนี้ออกจาก central ด้วย" ได้ · ไม่ติ๊ก = คงไว้แบบ Pause)
  central Pause เครื่องก่อน (ปิด session ของ cm-monitor) แล้วรัน `remove-cm-monitor.ps1` บนเครื่องผ่าน WinRM แบบเดียวกับตอนติดตั้ง
- **บนเครื่อง**: ดับเบิลคลิก `remove-cm-monitor.bat` (มีใน zip) แล้วลบเครื่องในหน้า Settings
- ปุ่ม Delete ในรายการเครื่อง = ลบออกจาก central อย่างเดียว **ไม่ได้ถอนออกจากเครื่อง**

ตัวถอนลบ: user `cm-monitor` + profile (`C:\Users\cm-monitor`), JEA endpoint + ค่าจำกัด, module ใน Program Files,
ใบรับรองที่ใช้เซ็น module (My / Root / TrustedPublisher), WinRM HTTPS listener + ใบรับรองที่ setup สร้าง, firewall rule,
สิทธิ์อ่านโฟลเดอร์ log, สิทธิ์อ่านรายการ service, สิทธิ์ห้าม logon, `C:\ProgramData\CentralMonitor` และ `CentralMonitor-setup`
แล้ว **ตรวจซ้ำทุกข้อ** แสดง "ไม่มีอะไรค้าง" หรือรายการที่ยังเหลือ · ถ้า setup เป็นคนเปิด service WinRM: ถอนบนเครื่องคืนค่าเดิมให้
(ถอนจากหน้าเว็บคงไว้เพราะใช้ WinRM อยู่) · ไม่แตะ WinRM 5985, user / ใบรับรอง / listener อื่นของเครื่อง
หาไม่เจอ manifest ก็ยังลบได้ (หาจากชื่อของเราเอง) · ข้อมูลที่เก็บไว้แล้วใน OpenSearch / Prometheus หมดอายุตามปกติ

## 2. ความปลอดภัย

| เรื่อง | ทำอย่างไร |
| --- | --- |
| บัญชี | local user `cm-monitor` ไม่ใช่ admin · อยู่แค่ Performance Monitor Users + Event Log Readers · ห้าม logon หน้าเครื่อง / RDP (WinRM ยังใช้ได้) |
| คำสั่งที่ทำได้ | JEA โหมด NoLanguage: เห็นแค่ Get-CMVersion / Metrics / Services / Events / LogTail / Inventory / Processes · คำสั่งอื่นถูกปฏิเสธ |
| ไฟล์ log | อ่านได้เฉพาะ path ที่ตรงกับ `C:\ProgramData\CentralMonitor\allowed-paths.txt` (แก้ได้เฉพาะ admin ของเครื่อง) · ไม่ผ่าน link / junction |
| การเชื่อมต่อ | HTTPS + NTLM · central ตรวจ thumbprint ก่อนส่งรหัสทุกครั้ง (ไม่ตรง = ไม่เชื่อมต่อ) · firewall รับ 5986 จาก IP central เท่านั้น · ไม่เปิด Basic / AllowUnencrypted / TrustedHosts |
| รหัสบน central | `data/state/secrets/winrm/<ชื่อ>.json` สิทธิ์ 0600 เข้ารหัสด้วย `CENTRAL_SECRET_KEY` · ไม่อยู่ใน puller.yaml / API / log · ลบเครื่อง = ลบรหัส · ติดตั้งจากหน้าเว็บ: รหัสใหม่ใช้จริงเมื่อ setup สำเร็จ |
| module | setup เซ็นไฟล์ด้วยใบรับรอง code signing ของเครื่องนั้นเอง (private key ส่งออกไม่ได้) ใช้ได้กับ RemoteSigned / AllSigned และแก้ไฟล์ = ลายเซ็นเสีย โหลดไม่ได้ |
| สิทธิ์ในหน้าเว็บ | เพิ่ม / แก้การเชื่อมต่อ / ดาวน์โหลดชุดติดตั้ง = admin · operator แก้ได้แค่แท็บการแจ้งเตือน + Log |

## 3. ไม่รบกวนโปรแกรมอื่น

- บนเครื่องมีแค่ process `wsmprovhost.exe` 1 ตัวของ session (priority BelowNormal) · จำกัด RAM 150 MB ต่อ session, สูงสุด 5 session, session ที่ไม่มีคำสั่ง 3 นาทีปิดเอง (ไม่ค้างหลัง central restart) · central ใช้ 1 session และปิดทุก session ก่อน central ดับ (ดู *เปิด session ใหม่อัตโนมัติ* ด้านล่าง) · ไม่โหลด profile ของ cm-monitor
- รอบถี่ (ทุก 30 วิ) ใช้ .NET PerformanceCounter ที่สร้างครั้งเดียว ไม่ผ่าน WMI · WMI ใช้แค่ inventory ชั่วโมงละครั้ง
- อ่านไฟล์ log แบบ FileShare ReadWrite + Delete (โปรแกรมเจ้าของหมุน / ลบไฟล์ได้ตลอด) ครั้งละไม่เกิน 1 MB แล้วปิดทันที
- CPU ของเครื่อง ≥ 90% → รอบนั้นเก็บแค่ metric (ข้าม event / log / process) · ติดต่อไม่ได้ → รอ 30 / 60 / 120 / 300 วิ ก่อนลองใหม่
- setup ไม่แตะ listener 5985 เดิม, SFTPServer, IIS, sshd, windows_exporter · ไม่ reboot · restart WinRM 1 ครั้งตอนติดตั้ง

### เปิด session ใหม่อัตโนมัติ (กัน "WinRM is not responding" เป็นช่วง ๆ)

session ที่เปิดค้างนาน RAM ของ `wsmprovhost.exe` จะค่อย ๆ โต (เคยเจอ 18.6 ชม. / 180 MB) จน Windows ปิด shell เพราะเกิน `MaxMemoryPerShellMB` 150 → รอบนั้นล้ม sensor ขึ้น DOWN

| ค่าใน `puller.yaml` (ใต้ `winrm:` ของเครื่อง) | ค่าเริ่มต้น | ทำอะไร |
| --- | --- | --- |
| `session_max_minutes` | 60 (5–1440) | อายุ session เกินนี้ → ปิด shell แล้วเปิดใหม่ |
| `session_max_mb` | 100 (30–4096) | RAM ของ session (`self.ws_mb` จาก Get-CMMetrics รอบก่อน) เกินนี้ → ปิดแล้วเปิดใหม่ |

- ตั้งในหน้า Settings > เครื่อง > การเชื่อมต่อ (ช่องว่าง = ค่าเริ่มต้น) · เครื่องเดิมไม่ต้องแก้ config
- เปิดใหม่ตอนต้นรอบเท่านั้น (ไม่ตัดกลางคำสั่ง) ปิด shell บน Windows จริง (WSMan Delete) แล้วคำสั่งแรกของรอบเปิดใหม่ → metric รอบนั้นยังได้ sensor ไม่ DOWN
- ทุกครั้งเขียน log ระดับ INFO: `[WINRM] INFO <เครื่อง> recycle session reason=age|memory age=..min ram=..MB`
- ระหว่างคำสั่ง shell ถูก Windows ปิด / เกินโควตา → เปิด session ใหม่แล้วลองซ้ำ 1 ครั้ง · สำเร็จ = ไม่นับว่าล้ม ไม่แจ้งเตือน (log INFO `shell closed by Windows ... retry once`)

ข้อความแจ้งเตือน (Availability) แยกตามสาเหตุ:

| สาเหตุ | ข้อความ |
| --- | --- |
| ต่อพอร์ตไม่ได้ | ต่อพอร์ต 5986 ไม่ได้ (เครื่องดับ หรือ firewall บล็อก) |
| thumbprint ไม่ตรง | ใบรับรอง WinRM ไม่ตรงกับ thumbprint ที่บันทึกไว้ |
| 401 | ล็อกอิน WinRM ไม่สำเร็จ (รหัสผิดหรือหมดอายุ) |
| โควตา (ลองซ้ำแล้วยังไม่ได้) | session ถูกปิดเพราะใช้หน่วยความจำเกินโควตา |

## 4. ประหยัดดิสก์

- Windows: ไฟล์ตั้งค่า < 50 KB · ระหว่างทำงานเขียนแค่ log วินิจฉัยเมื่อมีปัญหา (≤ 5 MB / วัน เก็บ 14 วัน) · ตำแหน่ง event / offset ไฟล์เก็บที่ central: `data/state/winrm-state.json`
- Prometheus: ~40–80 series ต่อเครื่อง (ไม่มี label ที่เปลี่ยนบ่อยเช่น PID) · อายุตาม `PROMETHEUS_RETENTION`
- OpenSearch: เฉพาะ Warning / Error / Critical (ตาม `storage.store_info_logs`) · ข้อความ event ตัดที่ 2 KB · ใช้ `collapse_repeats` ได้เหมือน Linux

## 5. ทำงานอย่างไร (ฝั่ง central)

```
puller (windows_pull.py) ── WinRM HTTPS 5986 ──> JEA CentralMonitor (Windows)
   ├─ metric แบบ node_exporter ──> http://central-puller:9110/win/<ชื่อ> <── Prometheus (job web-nodes, label job/instance/web ของเครื่อง)
   ├─ Event log + ไฟล์ log ──> data/buffer ──> otel ──> OpenSearch   (source: system / application / ชื่อใน Log)
   └─ service / process / event 15 นาที ──> data/state/system/<ชื่อ>.json (หน้ารายละเอียดเครื่อง)
```

- metric ใช้ชื่อเดียวกับ node_exporter (`node_cpu_seconds_total`, `node_memory_MemAvailable_bytes`, `node_filesystem_*` ไดรฟ์ = `C:` ...)
  -> หน้าแรก, sensor, bottleneck, custom alert rules, การ์ด Teams, Daily Summary ใช้เกณฑ์ / query เดิมของ Linux ได้ทั้งหมด
- load1 ของ Windows = งานที่รอ CPU (Processor Queue Length) + core ที่กำลังทำงาน เฉลี่ยแบบ 1 / 5 / 15 นาที
- service ที่ตั้งเป็น Automatic แต่หยุดอยู่ = `failed` (แดง) · Manual ที่หยุด = `inactive`
- กฎแจ้งเตือน (Custom alert rules) เลือก OS ได้: any / linux / windows
- sensor *WinRM collection* แทน *Log pull (SSH)* · Availability ของ Windows = WinRM ตอบภายใน 120 วินาที

## 6. แก้ปัญหา

### Log บนเครื่อง (module 1.1.6+)

อยู่ในโฟลเดอร์ `logs` ข้างไฟล์ที่แตกจาก zip (โฟลเดอร์เดียวกับ log การติดตั้ง) · ติดตั้งจากหน้าเว็บ (ไม่มี zip): `C:\ProgramData\CentralMonitor\logs`

| ไฟล์ | เขียนเมื่อ | มีอะไร |
| --- | --- | --- |
| `setup-*.log` / `remove-*.log` | รัน setup / remove | ทุกขั้นตอนการติดตั้ง / ถอน |
| `cm-monitor-YYYYMMDD.log` | central เรียกข้อมูลแล้วมีปัญหา | ดูด้านล่าง · ≤ 5 MB / วัน เก็บ 14 วัน |
| `check-*.log` | รัน `check-cm-monitor.bat` | รายงานทั้งหมดที่แสดงบนจอ (เก็บ 10 ไฟล์ล่าสุด) |

ตัวอย่าง `cm-monitor-YYYYMMDD.log` (1 บรรทัด = เวลา · ระดับ · PID ของ session · เกิดอะไร · `=> CAUSE:` สาเหตุที่น่าจะเป็น):

```
2026-12-14 09:00:02 INFO  [pid 4120] new WinRM session: module 1.1.6, user WIN01\cm-monitor, PowerShell 5.1... (events since ... follow, if any)
2026-12-14 09:00:02 EVENT [pid 4120] WinRM event 142 (Error) at 2026-12-14 08:41:10: ... MaxMemoryPerShellMB ... => CAUSE: the session used more memory than MaxMemoryPerShellMB, Windows closed the shell
2026-12-14 09:20:31 WARN  [pid 4120] session memory 104 MB after Get-CMMetrics, session age 20 min (...)
2026-12-14 09:25:00 ERROR [pid 4120] Get-CMLogTail -Path D:\App\logs\a.log: UnauthorizedAccessException: ... (CentralMonitor.psm1 line 590: ...) => CAUSE: ...
2026-12-14 09:30:12 WARN  [pid 4120] Get-CMInventory slow: 7.4 s (machine busy?)
```

- **INFO** ทุกครั้งที่ central เปิด session ใหม่ (ปกติชั่วโมงละครั้ง) แล้วตามด้วย **EVENT** = warning / error ของ WinRM (Microsoft-Windows-WinRM/Operational) และ wsmprovhost.exe crash ตั้งแต่บรรทัดล่าสุด → ใช้ดูว่า session ก่อนหน้าจบเพราะอะไร (เกินหน่วยความจำ / shell เต็ม / ล็อกอินไม่ผ่าน / timeout)
- **ERROR** คำสั่ง `Get-CM*` ล้ม: ชื่อคำสั่ง + ค่าที่ส่ง + ข้อความ error + บรรทัดใน module · **WARN** คำสั่งช้า > 5 วิ / RAM ของ session ≥ 100 MB
- ข้อความเดิมซ้ำทุกรอบ → เขียนครั้งเดียวต่อ 30 นาที · ไม่มีปัญหา = ไม่เขียนอะไร (นอกจาก INFO ตอนเปิด session)
- บัญชี cm-monitor เขียนได้เฉพาะโฟลเดอร์นี้ (setup ให้สิทธิ์ Modify, ชื่อโฟลเดอร์อยู่ใน `C:\ProgramData\CentralMonitor\log-dir.txt` ที่แก้ได้เฉพาะ admin) · remove-cm-monitor เอาสิทธิ์ออก (ไฟล์ log ยังอยู่)
- ย้าย / ลบโฟลเดอร์ zip แล้ว → ไม่มี log (check-cm-monitor เตือน) รัน setup ใหม่จากที่ใหม่
- `check-cm-monitor.bat` แสดง *Why WinRM sessions ended (last 24 h)* + 20 บรรทัดล่าสุดของ log นี้ด้วย
- module เปลี่ยนเป็น 1.1.6 → อัปเดตบนเครื่อง (Settings > Edit เครื่อง > อัปเดตบนเครื่อง) หรือรัน setup ซ้ำ


| อาการ | สาเหตุ / ทางแก้ |
| --- | --- |
| ทดสอบ: เชื่อมต่อ ...:5986 ไม่ได้ | ยังไม่ได้รัน setup / firewall ระหว่างวงบล็อก 5986 (ทดสอบ: `nc -vz <ip> 5986` บน central) |
| ใบรับรองไม่ตรง | ติดตั้งใหม่แล้วใบรับรองเปลี่ยน -> Scan certificate แล้วเทียบกับที่ setup แสดง |
| รหัสผ่าน / user ไม่ถูกต้อง | ใส่รหัสใหม่ หรือ `setup-cm-monitor.bat resetpw` |
| `... CentralMonitor.psm1 is not digitally signed` | เครื่องบังคับลายเซ็น / ไฟล์ติดป้ายจากอินเทอร์เน็ต -> รัน `setup-cm-monitor.bat` รุ่นที่เซ็น module เอง (ใบรับรอง CN=Central Monitor Module Signing เชื่อถือเฉพาะเครื่องนั้น ถอนด้วย remove-cm-monitor.bat) |
| ไม่พบ endpoint CentralMonitor | รัน setup-cm-monitor.bat (ต้องการ PowerShell 5.1 = Server 2016 ขึ้นไป) |
| log ไฟล์ไม่เข้า / ตรวจ log บอกไม่พบไฟล์ | โฟลเดอร์ไม่อยู่ใน LogPaths -> แก้ config แล้วรัน setup ซ้ำ |
| puller log: `pypsrp not installed` | `cm-update --rebuild` (image ของ puller ต้อง build ใหม่) |
| session ถูกปิดเพราะใช้หน่วยความจำเกินโควตา (ซ้ำบ่อย) | ลด `session_max_mb` / `session_max_minutes` ในแท็บการเชื่อมต่อ · ดู RAM ของ session ใน puller log (`recycle session ... ram=`) |
| รหัสอ่านไม่ได้หลังเปลี่ยน CENTRAL_SECRET_KEY | ใส่รหัสผ่านใหม่ในฟอร์มของเครื่องนั้น |

ทดสอบโดยไม่ต้องเพิ่มเครื่อง (วัด CPU / RAM ของ session บน Windows): `scripts/win-poc.sh --host <ip> --thumbprint <..> --once`
