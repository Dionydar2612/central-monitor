"""
node_exporter_test.py - ปุ่ม "ทดสอบ node_exporter" ในหน้า Settings (Prometheus / node_exporter · CPU · Memory · Disk)

ตรวจจาก central-api ซึ่งอยู่ network เดียวกับ Prometheus (ไปถึงได้ = Prometheus ไปถึงได้):
  1. connect  ต่อ host:port ได้ไหม (DNS / พอร์ตปิด / firewall / timeout)
  2. http     GET <scheme>://<instance><metrics_path> ตอบ 200 ไหม (404 = path ผิด · TLS / ใบรับรอง)
  3. metrics  เป็น node_exporter จริงไหม + สรุป CPU (core) · Memory · Disk ที่อ่านได้
  4. prometheus  (เฉพาะเครื่องที่บันทึกแล้ว) Prometheus scrape สำเร็จไหม + error ล่าสุดของ Prometheus
อ่านอย่างเดียว ไม่บันทึกอะไร
"""

import json
import re
import socket
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request

import settings
import targets_service

MAX_BYTES = 20 * 1024 * 1024
TIMEOUT = 8

_SAMPLE = re.compile(r"^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{[^}]*\})?\s+(\S+)")
_LABEL = re.compile(r'(\w+)="((?:[^"\\]|\\.)*)"')
# filesystem ที่ไม่ใช่ดิสก์จริง (Dashboard / sensor ใช้เกณฑ์เดียวกัน)
_SKIP_FS = ("tmpfs", "devtmpfs", "overlay", "squashfs", "nsfs", "fuse.lxcfs", "autofs", "ramfs")


def _split_hostport(instance):
    host, port = instance.rsplit(":", 1)
    return host.strip("[]"), int(port)


def _step(steps, step, ok, message):
    steps.append({"step": step, "ok": bool(ok), "message": message})
    return ok


def _gb(v):
    return f"{v / 1024 ** 3:.1f} GB"


def summarize(text):
    """เนื้อหา /metrics -> สรุป node_exporter (None ถ้าไม่ใช่ node_exporter)"""
    cpus, version = set(), None
    mem = {}
    fs = {}
    load1 = None
    names = set()
    for line in text.splitlines():
        if not line or line[0] == "#":
            continue
        m = _SAMPLE.match(line)
        if not m:
            continue
        name, labels, value = m.group(1), dict(_LABEL.findall(m.group(2) or "")), m.group(3)
        names.add(name)
        try:
            v = float(value)
        except ValueError:
            continue
        if name == "node_cpu_seconds_total":
            cpus.add(labels.get("cpu"))
        elif name in ("node_memory_MemTotal_bytes", "node_memory_MemAvailable_bytes"):
            mem[name] = v
        elif name == "node_filesystem_size_bytes" and labels.get("fstype") not in _SKIP_FS:
            fs.setdefault(labels.get("mountpoint", "?"), {})["size"] = v
        elif name == "node_filesystem_avail_bytes" and labels.get("fstype") not in _SKIP_FS:
            fs.setdefault(labels.get("mountpoint", "?"), {})["avail"] = v
        elif name == "node_load1":
            load1 = v
        elif name == "node_exporter_build_info":
            version = labels.get("version")
    if not any(n.startswith("node_") for n in names):
        return None
    disks = [{"mount": mp, "size": _gb(d["size"]), "used_pct": round(100 * (1 - d.get("avail", 0) / d["size"]), 1)}
             for mp, d in sorted(fs.items()) if d.get("size")]
    total = mem.get("node_memory_MemTotal_bytes")
    avail = mem.get("node_memory_MemAvailable_bytes")
    return {
        "version": version,
        "cpu": len(cpus - {None}) or None,
        "memory": _gb(total) if total else None,
        "memory_used_pct": round(100 * (1 - avail / total), 1) if total and avail is not None else None,
        "disks": disks[:10],
        "load1": load1,
        "missing": [k for k, ok in (("CPU", bool(cpus)), ("Memory", bool(total)), ("Disk", bool(disks))) if not ok],
    }


def _prometheus_status(job, instance):
    """สถานะ target ใน Prometheus (เครื่องที่บันทึกแล้ว) -> dict หรือ None (ยังไม่มีใน Prometheus)"""
    url = settings.PROMETHEUS + "/api/v1/targets?state=active"
    with urllib.request.urlopen(url, timeout=5) as r:
        data = json.load(r)
    for t in (data.get("data") or {}).get("activeTargets") or []:
        lb = t.get("labels") or {}
        if lb.get("job") == job and lb.get("instance") == instance:
            return t
    return None


def run(host, prom, job=None, saved=False):
    instance, scheme, path = targets_service.prom_endpoint(host, prom)
    steps = []
    if not targets_service.INSTANCE_RE.match(instance or ""):
        _step(steps, "config", False, "ช่อง node_exporter ไม่ถูกต้อง ใส่ host:port เช่น 10.0.10.11:9100 หรือ URL เช่น https://web.com/metrics")
        return {"ok": False, "url": None, "steps": steps}
    if scheme not in ("http", "https") or not re.match(r"^/[A-Za-z0-9._/-]*$", path):
        _step(steps, "config", False, "scheme ต้องเป็น http / https และ metrics path ต้องขึ้นต้นด้วย /")
        return {"ok": False, "url": None, "steps": steps}
    h, port = _split_hostport(instance)
    url = f"{scheme}://{instance}{path}"
    out = {"ok": False, "url": url, "steps": steps, "summary": None, "prometheus": None}

    # 1. ต่อพอร์ตได้ไหม
    t0 = time.time()
    try:
        with socket.create_connection((h, port), timeout=5):
            pass
        _step(steps, "connect", True, f"ต่อ {instance} ได้ ({(time.time() - t0) * 1000:.0f} ms)")
    except socket.gaierror:
        _step(steps, "connect", False, f"หาชื่อเครื่อง {h} ไม่เจอ (DNS / ชื่อผิด)")
        return out
    except ConnectionRefusedError:
        _step(steps, "connect", False, f"พอร์ต {port} ปิด - node_exporter ไม่ได้รัน หรือ listen คนละพอร์ต "
                                      "(ติดตั้ง: sudo apt install -y prometheus-node-exporter)")
        return out
    except (socket.timeout, TimeoutError):
        _step(steps, "connect", False, f"ต่อ {instance} ไม่ได้ภายใน 5 วินาที - เครื่องดับ หรือ firewall บล็อกพอร์ต {port} จาก central")
        return out
    except OSError as e:
        _step(steps, "connect", False, f"ต่อ {instance} ไม่ได้: {e.strerror or e}")
        return out

    # 2. HTTP
    t0 = time.time()
    try:
        req = urllib.request.Request(url, headers={"Accept": "text/plain", "User-Agent": "central-monitor-test"})
        with urllib.request.urlopen(req, timeout=TIMEOUT, context=ssl.create_default_context()) as r:
            body = r.read(MAX_BYTES + 1)
            status = r.status
        ms = (time.time() - t0) * 1000
        if len(body) > MAX_BYTES:
            _step(steps, "http", False, f"{url} ตอบใหญ่เกิน {MAX_BYTES // 1024 // 1024} MB")
            return out
        _step(steps, "http", True, f"HTTP {status} · {len(body) / 1024:.0f} KB · {ms:.0f} ms" + (" (ช้า: Prometheus timeout 10 วินาที)" if ms > 5000 else ""))
    except urllib.error.HTTPError as e:
        hint = {404: "metrics path ผิด (ปกติคือ /metrics)", 401: "ต้องล็อกอิน (Prometheus ไม่ได้ตั้งรหัสไว้)",
                403: "ถูกปฏิเสธ (IP ของ central ไม่ได้รับอนุญาต)"}.get(e.code, "")
        _step(steps, "http", False, f"{url} ตอบ HTTP {e.code}{' - ' + hint if hint else ''}")
        return out
    except urllib.error.URLError as e:
        r = e.reason
        if isinstance(r, ssl.SSLCertVerificationError):
            _step(steps, "http", False, f"ใบรับรอง HTTPS ไม่ผ่าน ({r.verify_message}) - Prometheus จะ scrape ไม่ได้เช่นกัน")
        elif isinstance(r, ssl.SSLError):
            _step(steps, "http", False, f"TLS ผิดพลาด ({r.reason}) - พอร์ตนี้อาจเป็น http ไม่ใช่ https")
        elif isinstance(r, (socket.timeout, TimeoutError)):
            _step(steps, "http", False, f"{url} ไม่ตอบภายใน {TIMEOUT} วินาที")
        else:
            _step(steps, "http", False, f"{url}: {r}")
        return out
    except (socket.timeout, TimeoutError):
        _step(steps, "http", False, f"{url} ไม่ตอบภายใน {TIMEOUT} วินาที")
        return out
    except (OSError, ValueError) as e:
        _step(steps, "http", False, f"{url}: {e}")
        return out

    # 3. เป็น node_exporter จริงไหม
    summary = summarize(body.decode("utf-8", "replace"))
    out["summary"] = summary
    if not summary:
        _step(steps, "metrics", False, "ตอบได้แต่ไม่ใช่ node_exporter (ไม่พบ metric node_*) - ตรวจพอร์ต / path")
        return out
    parts = []
    if summary["cpu"]:
        parts.append(f"CPU {summary['cpu']} core")
    if summary["memory"]:
        parts.append(f"Memory {summary['memory']} (ใช้ {summary['memory_used_pct']}%)")
    if summary["disks"]:
        parts.append("Disk " + ", ".join(f"{d['mount']} {d['size']} ({d['used_pct']}%)" for d in summary["disks"][:4]))
    ver = f"node_exporter {summary['version']} · " if summary["version"] else ""
    miss = f" · ไม่พบ {', '.join(summary['missing'])} (collector ถูกปิด?)" if summary["missing"] else ""
    _step(steps, "metrics", not summary["missing"], ver + " · ".join(parts) + miss)

    # 4. Prometheus (เฉพาะเครื่องที่บันทึกแล้ว)
    if saved and job:
        try:
            t = _prometheus_status(job, instance)
            if t is None:
                _step(steps, "prometheus", True, "ยังไม่อยู่ใน Prometheus (บันทึกแล้วรอ ~30 วินาที ให้ Prometheus โหลด target ใหม่)")
            else:
                out["prometheus"] = {k: t.get(k) for k in ("health", "lastError", "lastScrape", "lastScrapeDuration", "scrapeUrl")}
                if t.get("health") == "up":
                    _step(steps, "prometheus", True, f"Prometheus scrape ได้ (job {job}) ล่าสุด {str(t.get('lastScrape', ''))[:19].replace('T', ' ')} UTC")
                else:
                    _step(steps, "prometheus", False, f"Prometheus scrape ไม่ได้ ({t.get('health')}): {t.get('lastError') or '-'}")
        except (OSError, ValueError) as e:
            _step(steps, "prometheus", False, f"อ่านสถานะจาก Prometheus ไม่ได้: {e}")
    out["ok"] = all(s["ok"] for s in steps)
    return out
