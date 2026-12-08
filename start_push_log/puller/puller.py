"""
puller.py - จุดเริ่มต้นของ central-puller (ระบบดึงข้อมูลจากเครื่องอื่น)
=======================================================================

รันด้วย:  python3 /app/puller.py   (docker/docker-compose.yml service "central-puller")

ไฟล์นี้บางโดยตั้งใจ ทำแค่ 3 อย่าง:
    1. เปิด HTTP server พอร์ต 8000 ให้ Prometheus มาอ่าน /metrics ของ puller
    2. เปิด HTTP ภายในพอร์ต 8001 ให้ปุ่ม "Load INFO log" ของหน้าเว็บ (ondemand.py)
    3. เริ่ม scheduler (วนดึงข้อมูลเป็นรอบ ๆ)

โครงของ puller (แต่ละไฟล์ทำหน้าที่เดียว แก้เรื่องไหนไปไฟล์นั้น)

    puller.py              จุดเริ่มต้น (ไฟล์นี้)
    scheduler.py           ควบคุมรอบ: interval, stagger, ลำดับขั้นตอน
    config.py              path ต่าง ๆ + อ่าน puller.yaml + แปลง "5m"/"1h" เป็นวินาที
    ssh_client.py          ช่องทาง SSH ไปเครื่องปลายทาง (stat, tail, find, cat)
    log_puller.py          ดึง log -> data/buffer  (ส่งต่อให้ otel) ตัด INFO ทิ้งก่อนเก็บ
    log_filter.py          แยก log เป็นรายการ + คัดระดับ (log_levels.py)
    journal.py             อ่าน systemd journal (logs[].path = journal / journal:<unit>)
    ondemand.py            ดึง INFO สดเฉพาะตอนกดปุ่มบนหน้าเว็บ (ไม่เก็บ)
    web_checks.py          เช็คเว็บ (uptime) + วันหมดอายุ SSL ตาม checks: ใน puller.yaml
    agent_bridge.py        เครื่อง Windows แบบ cm-agent (Fluent Bit) -> metrics แบบ node_exporter + snapshot
    ntp_monitor.py         ตรวจ NTP server (offset / RTT / stratum) ตาม ntp.servers ใน puller.yaml
    sensor_monitor.py      สถานะ sensor ต่อเครื่อง (แบบ PRTG) ทุก 30 วินาที -> sensors.json + System log
    events.py              เขียน System log (data/state/events.log)
    checkpoint.py          จำ byte offset ที่ดึงแล้ว (data/state/checkpoints.json)
    system_info.py         เก็บ load/memory/service/process/event + history
    windows_pull.py        เครื่อง Windows แบบไม่ลง agent (WinRM -> JEA) metric แบบ node_exporter + log + สถานะ
    winrm_client.py        ช่องทาง WinRM HTTPS (ตรวจ thumbprint) · cm_secrets.py  รหัสผ่าน WinRM (เข้ารหัส)
    prometheus_targets.py  สร้าง data/prometheus/web-nodes.json ให้ Prometheus
    metrics.py             ตัวชี้วัดสุขภาพของ puller เอง (/metrics)

ข้อมูลไหลไปไหน
    เครื่อง web --SSH--> log_puller --> data/buffer/*.log --> otel --> OpenSearch
    เครื่อง web --SSH--> system_info --> data/state/system/*.json --> web_dashboard
    puller.yaml --> prometheus_targets --> data/prometheus/web-nodes.json --> Prometheus
"""

import os
import signal
import sys

from prometheus_client import start_http_server

from config import METRICS_PORT
from ondemand import start_server as start_ondemand_server
from scheduler import run_forever
from sensor_monitor import start as start_sensor_monitor
from web_checks import start as start_web_checks
from ntp_monitor import start as start_ntp_monitor
from search_analytics import start as start_search_analytics
from agent_bridge import start as start_agent_bridge
from windows_pull import start as start_windows_pull


def _shutdown(signum, frame):
    """docker stop ส่ง SIGTERM: ปิด session WinRM ก่อนออก (ไม่ทิ้ง shell ค้างบนเครื่อง Windows)"""
    try:
        from windows_pull import close_all
        close_all()
    finally:
        sys.exit(0)


def start_buffer_cleaner():
    """ลบไฟล์ log พักใน data/buffer ที่เก่ากว่า storage.buffer_retention (cleanup/cleanup-buffer.py)
    ปิดได้ด้วย CENTRAL_BUFFER_CLEANER=0 (เช่น ใช้ systemd timer แทน)"""
    if os.environ.get("CENTRAL_BUFFER_CLEANER", "1").strip() == "0":
        return
    import importlib.util
    import threading
    path = os.environ.get("CENTRAL_BUFFER_CLEANER_SCRIPT", "/app/cleanup/cleanup-buffer.py")
    try:
        spec = importlib.util.spec_from_file_location("cleanup_buffer", path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
    except Exception as e:      # ไม่มีไฟล์ / อ่านไม่ได้ -> ดึงข้อมูลต่อได้ แต่ buffer ไม่ถูกลบ
        print(f"[CLEANUP ERROR] {e}")
        return
    threading.Thread(target=mod.run_loop, name="buffer-cleaner", daemon=True).start()
    print("[CLEANUP] buffer cleaner started")


def main():
    print("[START] central-puller")
    signal.signal(signal.SIGTERM, _shutdown)

    # เปิด /metrics ก่อนเริ่มดึง เพื่อให้ healthcheck ผ่านแม้รอบแรกยังไม่จบ
    start_http_server(METRICS_PORT)
    print(f"[METRICS] http://0.0.0.0:{METRICS_PORT}/metrics")

    try:
        start_ondemand_server()
    except Exception as e:      # เปิดพอร์ตไม่ได้ -> ปุ่ม Load INFO log ใช้ไม่ได้ แต่การดึงปกติยังทำงาน
        print(f"[ONDEMAND ERROR] {e}")

    start_buffer_cleaner()      # ลบไฟล์ใน data/buffer ที่ครบอายุ thread แยก (เดิมเป็น container buffer-cleaner)
    start_web_checks()          # เช็คเว็บ/SSL (puller.yaml -> checks:) thread แยก
    start_ntp_monitor()         # ตรวจ NTP server (puller.yaml -> ntp.servers) thread แยก
    start_search_analytics()    # User Analytics: อ่าน Nginx access log -> สถิติการค้นหา (puller.yaml -> search_analytics)
    start_sensor_monitor()      # สถานะ sensor ต่อเครื่อง (CPU/Memory/Disk/Availability/Log pull) + System log

    try:
        start_windows_pull()    # เครื่อง Windows (type: winrm) ไม่ลง agent: thread ต่อเครื่อง + /win/<ชื่อ> พอร์ต 9110
    except Exception as e:
        print(f"[WINRM ERROR] {e}")

    try:
        start_agent_bridge()    # เครื่อง Windows แบบ cm-agent: แปลงข้อมูลจาก central-agent-gw -> /win/<ชื่อ>
    except Exception as e:
        print(f"[AGENT ERROR] {e}")

    run_forever()


if __name__ == "__main__":
    main()
