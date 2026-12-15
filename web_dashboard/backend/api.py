"""
api.py - จุดเริ่มต้นของ web_dashboard (Flask): เส้นทาง (routes) ทั้งหมด
=====================================================================

ไฟล์นี้ทำหน้าที่ "รับ request -> เรียกบริการ -> ส่ง JSON กลับ" เท่านั้น
logic จริงแยกอยู่ในโมดูลของตัวเอง:

    settings.py         ค่าตั้งต้น/environment/รายชื่อเครื่องจาก puller.yaml
    auth.py             ตรวจรหัสผ่านตอนล็อกอิน
    clients.py          เรียก Prometheus / OpenSearch
    metrics_service.py  CPU/Memory/Disk (ตอนนี้, กราฟ, ณ เวลาของ log)
    logs_service.py     ค้น/นับ log + ผูกกับ metrics
    system_state.py     อ่านไฟล์สถานะที่ puller เขียน (service/process/event/Last pull)

รันด้วย gunicorn:  gunicorn --bind 0.0.0.0:8000 api:app   (service central-api)
หน้าเว็บ (frontend/) ถูกเสิร์ฟจากไฟล์นี้ที่ "/" และ /dashboard.js, /dashboard.css

ตาราง API (ทุกเส้นต้องล็อกอินก่อน ยกเว้น /health /login /api/login)
    GET  /health                  ตรวจว่าเว็บทำงาน (healthcheck ของ docker)
    GET  /login, /                หน้า login / หน้า dashboard
    POST /api/login | /api/logout | GET /api/me
    GET  /api/web-status          รายชื่อเครื่อง + online/offline (จาก Prometheus `up`)
    GET  /api/overview            ภาพรวมทุกเครื่อง: Total/Up/Down + CPU/Memory/Disk/สถานะ ต่อเครื่อง
    GET  /api/live-processes?web= process ต่อ CPU core + top memory วัดสดผ่าน puller (cache 20 วินาที)
    GET  /api/summary?web=        สรุปเครื่อง: สถานะ, Last pull, จำนวน problem, metrics
    GET  /api/metrics?web=        metrics ตอนนี้ + service/process/event
    GET  /api/metrics/history     กราฟย้อนหลัง (web, start, end เป็น unix วินาที)
    GET  /api/problems?web=&size=&level=&type=   รายการ log ของเครื่อง (level = ERROR,WARN,INFO / type = ชนิด log)
    GET  /api/log-stats?web=      จำนวน log แยกตาม level และ type (ตัวเลขบนปุ่มตัวกรอง) + kinds = จำนวนชนิด
    GET  /api/logs/grouped?web=   log แบบรวมกลุ่ม 1 ปัญหา = 1 แถว (fp, count, first, last, จำนวนเครื่อง)
    GET  /api/log-markers?web=&start=&end=   จุด ERROR/WARN บนเส้นเวลาของกราฟ
         (/api/problems และ /api/log-stats รับ start/end ได้ด้วย = เฉพาะช่วงนั้น)
    GET  /api/problems/detail     log 1 รายการ + สถานะเครื่อง ณ เวลานั้น (web, id)
    GET  /api/logs/search?q=&web=&level=&type=&start=&end=   ค้นข้อความใน log ทั้ง index (web ว่าง = ทุกเครื่อง)
    PUT  /api/targets/<name>/pause   {"paused": true|false}  (operator ขึ้นไป)
    POST /api/logs/ack {"ids","note","web"}  /api/logs/unack {"ids"}   รับทราบ log -> ซ่อน (operator ขึ้นไป)
         /api/problems?acked=1 = รวม log ที่รับทราบแล้ว
    GET  /api/checks              web / SSL checks + ผลล่าสุด   POST/PUT/DELETE /api/checks[/<name>] (admin)
    PUT  /api/checks/<name>/pause    (operator ขึ้นไป)
    GET/POST /api/users  PUT/DELETE /api/users/<name>   จัดการผู้ใช้ (admin)
    GET  /events                  หน้า Status & Logs (sensor ตามสถานะ + System log + Activity log)
    GET  /api/sensors?status=warning,error&web=&history=1   sensor ต่อเครื่อง (puller/sensor_monitor.py)
    GET  /api/events?kind=system|activity&limit=&since=&q=   System log / Activity log (activity = admin)
    GET  /api/events/summary?since_system=&since_activity=   ตัวเลขบนป้ายหัวหน้าเว็บ
    POST /api/sensors/ack {"id","note"}  /api/sensors/unack {"id"}   รับทราบปัญหา (operator ขึ้นไป)
    GET  /api/sensors/history?id=&range=1h|6h|24h|7d|30d               กราฟย้อนหลังของ sensor
    GET  /api/incidents?hours=24&web=   ปัญหาที่เกิดแล้ว (เริ่ม/จบ/นานเท่าไหร่/ค่าสูงสุด) + ที่ยังเป็นอยู่
    ทุก POST/PUT/DELETE + ล็อกอิน/ออก ถูกบันทึกใน Activity log (audit_service.py) โดยอัตโนมัติ

สิทธิ์ (role) ตรวจที่ require_authentication -> _required_role
    viewer   ดูอย่างเดียว      operator  + pause/resume, Load INFO log, เลือก service ที่แสดง
    admin    + Settings ทั้งหมด (เครื่อง, checks, ผู้ใช้)
    GET  /api/info-logs?web=&lines=&source=&start=&end=
                                  ปุ่ม "Load INFO log": INFO สดจากเครื่อง (ผ่าน puller) ไม่เก็บไว้ที่ไหน
         (/api/problems, /api/log-stats แสดงเฉพาะ ERROR / WARN: ระบบไม่เก็บ INFO)

    หน้า Settings (เพิ่ม/แก้/ลบเครื่องใน puller.yaml)  logic อยู่ที่ targets_service.py
    GET  /settings                หน้า Settings (settings.html)
    GET  /api/targets             รายการเครื่อง + public key ของ central
    GET/PUT /api/targets/<name>/services   service ที่เลือกให้แสดงในการ์ด Service
    POST /api/targets             เพิ่มเครื่อง
    PUT  /api/targets/<name>      แก้เครื่อง (ชื่อเปลี่ยนไม่ได้)
    DELETE /api/targets/<name>    ลบเครื่อง
    POST /api/targets/host-key    สแกน SSH host key ของ host:port (ยังไม่เก็บ)
    POST /api/targets/winrm-cert  อ่าน thumbprint ใบรับรอง WinRM ของเครื่อง Windows (ยังไม่เก็บ)
    POST /api/targets/winrm-test  ทดสอบเชื่อมต่อ Windows (WinRM -> JEA) ด้วยค่าที่กรอกในฟอร์ม
    GET  /api/targets/<name>/browse?path=  เลือกไฟล์ log บนเครื่อง (โฟลเดอร์ / ไฟล์ของ 1 โฟลเดอร์ · ไม่เปิดไฟล์)
    POST /api/targets/node-exporter-test  ทดสอบ node_exporter (ต่อได้ไหม · เป็น node_exporter จริงไหม · CPU / Memory / Disk · Prometheus)
    GET  /api/targets/windows-setup.zip?central=<IP>[&name=]  ชุดติดตั้งบนเครื่อง Windows (.bat) พร้อมค่าตั้ง (+ รหัสของเครื่อง)
    POST /api/targets/<name>/winrm-install  ติดตั้งให้เครื่อง Windows จากหน้าเว็บ (บัญชี admin ใช้ครั้งเดียว ไม่เก็บ)
    GET  /api/targets/<name>/winrm-install  สถานะการติดตั้ง / ถอน (หน้าเว็บถามทุก ~3 วินาที)
         POST body mode=update = อัปเดต module บนเครื่อง (รหัส cm-monitor คงเดิม)
    GET  /api/targets/winrm-versions        รุ่น module บนเครื่อง Windows แต่ละเครื่อง เทียบรุ่นที่มากับ central
    GET  /api/host/<web>/win-services|win-tasks|win-programs   เครื่อง Windows: Service / Task Scheduler / exe ที่รันอยู่ (ดึงสด)
    POST /api/targets/<name>/winrm-uninstall  ถอนทุกอย่างออกจากเครื่อง Windows จากหน้าเว็บ (+ ลบเครื่องออกจาก central)
"""

import json
import os
import re
import time
from urllib.parse import quote

from ruamel.yaml import YAMLError
from flask import Flask, g, jsonify, redirect, request, send_from_directory, session

import settings
from auth import AUTH_USERNAME, check_credentials, session_role
import audit_service
import log_ack_service
import checks_service
import sensors_service
import users_service
import retention_service
import apps_service
import alert_settings_service
import notify_service
import alert_rules_service
import host_details
import ntp_service
import analytics_service
import netsec_service
import ui_order_service
from users_service import UserError, role_at_least
from clients import prom_value, puller_get, puller_post
from settings import STATE_DIR, resolve_web_name
from logs_service import (
    get_errors_15m,
    get_info_logs,
    get_log_detail,
    get_log_markers,
    get_grouped_logs,
    get_log_stats,
    get_logs,
    get_problem_count,
    search_logs,
)
from metrics_service import (
    classify_state,
    get_current_metrics,
    HISTORY_SETS,
    get_cpu_cores,
    get_metrics_history,
    get_web_prometheus_config,
)
from overview_service import get_overview
import overview_history
from settings import STATIC_DIR, load_web_targets
from system_state import last_pull_time
import targets_service
from targets_service import ValidationError

# static_url_path="" : ไฟล์ใน frontend/ เสิร์ฟที่ราก เช่น /dashboard.js
app = Flask(__name__, static_folder=STATIC_DIR, static_url_path="")

app.secret_key = settings.SECRET_KEY

app.config.update(
    SESSION_COOKIE_HTTPONLY=True,       # JS อ่าน cookie ไม่ได้
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=settings.COOKIE_SECURE,   # true เมื่อใช้ HTTPS
)

# ช่วงเวลาสูงสุดที่ขอกราฟย้อนหลังได้ (31 วัน) กันการ query หนักเกินไป
MAX_HISTORY_SECONDS = 31 * 24 * 3600


# ============================================================
# ป้องกันทุกเส้นทาง: ต้องล็อกอินก่อน
# ============================================================

@app.before_request
def require_authentication():
    """ทำงานก่อนทุก request เส้นทางที่เปิดให้ไม่ต้องล็อกอิน: /health /login /api/login /static/
    ที่เหลือ: /api/* ตอบ 401, หน้าเว็บ redirect ไป /login"""
    if request.path in ("/health", "/login", "/api/login"):
        return None

    if request.path in ("/api/internal/ssh-hosts", "/api/internal/deploy-event", "/api/internal/auth",
                        "/api/internal/sso-redeem", "/api/internal/user"):
        return None                                # ตรวจ token ของ Deploy Manager ในตัว endpoint เอง

    if request.path.startswith("/static/"):
        return None

    if not session.get("authenticated"):
        if request.path.startswith("/api/"):
            return jsonify({"error": "authentication_required"}), 401
        return redirect("/login")

    # role ปัจจุบัน (ผู้ใช้ถูกลบ -> ออกจากระบบทันที, ถูกลดสิทธิ์ -> มีผลทันที)
    role = session_role(session.get("username", ""), session.get("role"))
    if role is None:
        session.clear()
        if request.path.startswith("/api/"):
            return jsonify({"error": "authentication_required"}), 401
        return redirect("/login")
    g.role = role

    # สิทธิ์รายหน้า (Settings > User Management): หน้าที่ไม่ได้รับสิทธิ์ -> ไปหน้าแรกที่เข้าได้
    username = session.get("username", "")
    page = _page_of(request.path)
    if page and not users_service.can_access(username, role, "central", page, AUTH_USERNAME):
        if request.path.startswith("/api/"):
            return jsonify({"error": "forbidden", "page": page}), 403
        return redirect(_first_page(username, role))
    # เครื่องที่เห็น (User Management): API ที่อ้างถึงเครื่องที่ไม่ได้รับสิทธิ์ -> 403 · ผลลัพธ์ถูกกรองใน scope_filter
    sc = _machine_scope()
    if sc and request.path.startswith("/api/") and request.path not in _SCOPE_SKIP and _touches_hidden(sc[1]):
        return jsonify({"error": "forbidden", "reason": "machine"}), 403
    needed = _required_role(request.method, request.path)
    if page == "analytics":
        needed = "viewer"                          # User Analytics: admin ให้สิทธิ์รายคนได้
    if not role_at_least(role, needed):
        if request.path.startswith("/api/"):
            return jsonify({"error": "forbidden", "required_role": needed}), 403
        return redirect("/")
    return None


_PAUSE_PATH = re.compile(r"^/api/(targets|checks)/[^/]+/pause$|^/api/(sensors|logs)/(un)?ack$|^/api/logs/(un)?ack-fp$"
                         r"|^/api/targets/[^/]+/sensor-(toggle|settings)$|^/api/targets/[^/]+/(log-status|browse)$")
_SERVICES_PATH = re.compile(r"^/api/targets/[^/]+/services$")
# Task Scheduler: อาร์กิวเมนต์ของคำสั่งอาจมีข้อมูลลับ -> operator ขึ้นไป
_WIN_TASKS_PATH = re.compile(r"^/api/host/[^/]+/win-tasks$")
_NETSEC_REFRESH = re.compile(r"^/api/netsec/[^/]+/refresh$")
_TARGET_PATH = re.compile(r"^/api/targets/(?!host-key$|winrm-cert$|winrm-test$|node-exporter-test$|windows-setup\.zip$)[^/]+$")


# ============================================================
# เครื่องที่เห็น: ผู้ใช้ที่ไม่ใช่ admin เห็นเฉพาะกลุ่ม / เครื่องที่ admin เลือก (users_service scope)
#   _machine_scope() -> None (ทุกเครื่อง) หรือ (ชื่อที่เห็น, ชื่อที่ซ่อน) รวม aliases
#   ขาเข้า: path / query / body ที่อ้างถึงเครื่องที่ซ่อน -> 403 · ขาออก: ตัดรายการ / key ของเครื่องที่ซ่อนออกจาก JSON
# ============================================================

_SCOPE_SKIP = ("/api/me", "/api/users", "/api/links", "/api/logout", "/api/access-log", "/api/ms365")
_SCOPE_FIELDS = ("web", "target", "name", "machine")


def _scope_sets(sc):
    groups, names = sc.get("groups") or [], set(sc.get("machines") or [])
    allowed, hidden, own = set(), set(), []
    for t in targets_service.list_targets():
        n = t.get("name")
        if not n:
            continue
        grp = str(t.get("group") or "")
        ok = n in names or any(grp == x or grp.startswith(x + "/") for x in groups)
        ids = {n, *[str(a) for a in (t.get("aliases") or []) if a]}
        (allowed if ok else hidden).update(ids)
        if ok:
            own.append(n)
    return allowed, hidden - allowed, sorted(own)


def _machine_scope(username=None, role=None):
    """None = เห็นทุกเครื่อง · (allowed, hidden, ชื่อเครื่องที่เห็น)"""
    cached = username is None
    if cached and hasattr(g, "_mscope"):
        return g._mscope
    name = session.get("username", "") if username is None else username
    role = getattr(g, "role", None) if role is None else role
    out = None
    if role != "admin" and name != AUTH_USERNAME:
        sc = (users_service.profile(name, AUTH_USERNAME) or {}).get("scope") or {}
        if sc.get("groups") or sc.get("machines"):
            try:
                out = _scope_sets(sc)
            except (OSError, YAMLError):
                out = (set(), set(), [])
    if cached:
        g._mscope = out
    return out


def _touches_hidden(hidden):
    from urllib.parse import unquote
    if any(unquote(p) in hidden for p in request.path.split("/")):
        return True
    if any(request.args.get(k) in hidden for k in _SCOPE_FIELDS):
        return True
    if request.method in ("POST", "PUT", "DELETE"):
        body = request.get_json(silent=True)
        if isinstance(body, dict) and any(isinstance(body.get(k), str) and body.get(k) in hidden for k in _SCOPE_FIELDS):
            return True
    return False


def _strip_hidden(v, hidden):
    if isinstance(v, list):
        out = []
        for x in v:
            if isinstance(x, dict) and any(isinstance(x.get(k), str) and x.get(k) in hidden for k in _SCOPE_FIELDS):
                continue
            if isinstance(x, str) and x in hidden:
                continue
            out.append(_strip_hidden(x, hidden))
        return out
    if isinstance(v, dict):
        return {k: _strip_hidden(x, hidden) for k, x in v.items() if k not in hidden}
    return v


@app.after_request
def scope_filter(response):
    sc = getattr(g, "_mscope", None)
    if (not sc or not request.path.startswith("/api/") or request.path in _SCOPE_SKIP
            or response.mimetype != "application/json" or response.status_code >= 400 or response.direct_passthrough):
        return response
    data = response.get_json(silent=True)
    if data is not None:
        response.set_data(json.dumps(_strip_hidden(data, sc[1]), ensure_ascii=False))
    return response


def _page_of(path):
    """หน้าเว็บของ Central ที่ path นี้เป็นของ (ตรวจสิทธิ์รายหน้า) · API ที่ใช้ร่วมหลายหน้าไม่นับ"""
    if path.startswith("/api/analytics"):
        return "analytics"
    return users_service.PAGE_BY_PATH.get(path)


def _access_of(username):
    prof = users_service.profile(username, AUTH_USERNAME)
    return prof["access"] if prof else {"central": [], "deploy": []}


def _first_page(username, role=None):
    """หน้าแรกที่ผู้ใช้เข้าได้ (ไม่มีหน้า Central เลย -> Deploy Manager / หน้าแจ้งไม่มีสิทธิ์)"""
    acc = _access_of(username)
    for k, _, path in users_service.CENTRAL_PAGES:
        if k in acc["central"]:
            return path
    return "/deploy/sso" if acc["deploy"] else "/no-access"


def _required_role(method, path):
    """role ขั้นต่ำของแต่ละเส้นทาง (ไม่ระบุ = viewer)"""
    if _PAUSE_PATH.match(path) or _NETSEC_REFRESH.match(path):
        return "operator"
    if path == "/api/ui-order" and method != "GET":
        return "operator"                          # ลากจัดลำดับเครื่อง / กลุ่ม
    if _SERVICES_PATH.match(path):
        return "viewer" if method == "GET" else "operator"
    if _WIN_TASKS_PATH.match(path):
        return "operator"
    if path in ("/settings", "/settings.html") or path.startswith("/api/alert-rules"):
        return "operator"                          # operator: Settings = เครื่อง (แท็บการแจ้งเตือน + Log) + Custom alert rules
    if path == "/api/targets" and method == "GET":
        return "operator"
    if _TARGET_PATH.match(path) and method == "PUT":
        return "operator"                          # operator แก้ได้เฉพาะการแจ้งเตือน + log (targets_update ตรวจอีกชั้น)
    if path == "/api/alert-settings" and method == "GET":
        return "operator"                          # ค่าเริ่มต้นสำหรับแสดงในช่องว่าง
    if path == "/api/groups/move":
        return "admin"                             # ย้ายกลุ่ม (แก้ puller.yaml)
    if path.startswith(("/api/targets", "/api/users", "/api/retention", "/api/alert-settings", "/api/notify-settings", "/api/agent-info",
                         "/api/ms365", "/api/access-log")) or path in ("/users", "/users.html"):
        return "admin"
    if path in ("/analytics", "/analytics.html") or path.startswith("/api/analytics"):
        return "admin"                             # User Analytics: ประวัติการค้นหาของผู้ใช้ = เฉพาะ admin
    if path.startswith(("/api/checks", "/api/apps", "/api/ntp")):
        return "viewer" if method == "GET" else "admin"
    if path == "/api/info-logs":
        return "operator"
    if path == "/api/events" and request.args.get("kind") == "activity":
        return "admin"
    return "viewer"


# ============================================================
# Activity log: บันทึกทุกการเปลี่ยนแปลงอัตโนมัติ (ไม่เก็บรหัสผ่าน)
# ============================================================

_AUDIT_RULES = [
    # (method, regex ของ path, ชื่อการกระทำ, ฟิลด์ที่เก็บจาก body)
    ("POST", re.compile(r"^/api/targets$"), "target.add", ("name", "host", "group", "paused")),
    ("PUT", re.compile(r"^/api/targets/(?P<t>[^/]+)/pause$"), "target.pause", ("paused", "reason")),
    ("POST", re.compile(r"^/api/targets/(?P<t>[^/]+)/sensor-toggle$"), "target.sensor_toggle", ("sensor", "disabled")),
    ("POST", re.compile(r"^/api/targets/(?P<t>[^/]+)/sensor-settings$"), "target.sensor_settings", ("sensor", "priority", "minutes", "warning", "error", "notify")),
    ("PUT", re.compile(r"^/api/targets/(?P<t>[^/]+)/services$"), "target.services", ()),
    ("POST", re.compile(r"^/api/targets/(?P<t>[^/]+)/deploy-key$"), "target.deploy_key", ("admin_user",)),
    ("POST", re.compile(r"^/api/targets/host-key$"), "target.scan_host_key", ("host", "port")),
    ("POST", re.compile(r"^/api/targets/winrm-cert$"), "target.scan_winrm_cert", ("host", "port")),
    ("POST", re.compile(r"^/api/targets/winrm-test$"), "target.test_winrm", ("host", "port", "user", "name")),
    ("POST", re.compile(r"^/api/targets/node-exporter-test$"), "target.test_node_exporter", ("host", "name")),
    ("GET", re.compile(r"^/api/targets/windows-setup\.zip$"), "target.windows_setup_download", ()),
    ("POST", re.compile(r"^/api/targets/(?P<t>[^/]+)/winrm-install$"), "target.windows_install", ("admin_user", "admin_port", "central", "mode")),
    ("POST", re.compile(r"^/api/targets/(?P<t>[^/]+)/winrm-uninstall$"), "target.windows_uninstall", ("admin_user", "admin_port", "delete_target")),
    ("POST", re.compile(r"^/api/targets/(?P<t>[^/]+)/agent-install$"), "target.agent_install", ("admin_user", "admin_port", "central")),
    ("POST", re.compile(r"^/api/targets/(?P<t>[^/]+)/agent-uninstall$"), "target.agent_uninstall", ("admin_user", "admin_port", "delete_target")),
    ("GET", re.compile(r"^/api/targets/(?P<t>[^/]+)/agent-package\.zip$"), "target.agent_package_download", ()),
    ("PUT", re.compile(r"^/api/targets/(?P<t>[^/]+)$"), "target.update", ("host", "group", "paused", "pause_reason")),
    ("DELETE", re.compile(r"^/api/targets/(?P<t>[^/]+)$"), "target.delete", ()),
    ("POST", re.compile(r"^/api/checks$"), "check.add", ("name", "url", "group")),
    ("PUT", re.compile(r"^/api/checks/(?P<t>[^/]+)/pause$"), "check.pause", ("paused",)),
    ("PUT", re.compile(r"^/api/checks/(?P<t>[^/]+)$"), "check.update", ("url", "group", "paused")),
    ("DELETE", re.compile(r"^/api/checks/(?P<t>[^/]+)$"), "check.delete", ()),
    ("PUT", re.compile(r"^/api/ui-order$"), "ui.order", ()),
    ("POST", re.compile(r"^/api/targets/(?P<t>[^/]+)/group$"), "target.group", ("group",)),
    ("POST", re.compile(r"^/api/groups/move$"), "group.move", ("from", "parent")),
    ("POST", re.compile(r"^/api/sensors/ack$"), "sensor.ack", ("id", "note")),
    ("POST", re.compile(r"^/api/sensors/unack$"), "sensor.unack", ("id",)),
    ("POST", re.compile(r"^/api/logs/ack$"), "log.ack", ("web", "note", "fps")),
    ("POST", re.compile(r"^/api/logs/unack$"), "log.unack", ("web",)),
    ("POST", re.compile(r"^/api/logs/ack-fp$"), "log.ack_fp", ("fp", "hours", "web", "note")),
    ("POST", re.compile(r"^/api/logs/unack-fp$"), "log.unack_fp", ("fp",)),
    ("POST", re.compile(r"^/api/users$"), "user.add", ("username", "role", "email", "access", "scope")),
    ("PUT", re.compile(r"^/api/retention$"), "settings.retention",
     ("log_retention", "incident_retention", "system_history_retention")),
    ("PUT", re.compile(r"^/api/alert-settings$"), "settings.alerts",
     ("alert_minutes", "hysteresis", "bottleneck", "thresholds")),
    ("PUT", re.compile(r"^/api/notify-settings$"), "settings.notify", ("enabled", "levels", "summary_times", "popup")),
    ("POST", re.compile(r"^/api/notify-settings/test$"), "settings.notify_test", ()),
    ("PUT", re.compile(r"^/api/notify-settings/cards$"), "settings.notify_cards", ("reset",)),
    ("POST", re.compile(r"^/api/notify-settings/cards/test$"), "settings.notify_cards_test", ("cat",)),
    ("PUT", re.compile(r"^/api/alert-rules$"), "settings.alert_rules", ()),
    ("POST", re.compile(r"^/api/apps$"), "apps.add", ("type", "web", "value", "name")),
    ("DELETE", re.compile(r"^/api/apps/(?P<t>[^/]+)$"), "apps.delete", ()),
    ("PUT", re.compile(r"^/api/apps/(?P<t>[^/]+)$"), "apps.update", ("type", "web", "value", "name")),
    ("POST", re.compile(r"^/api/apps/bulk$"), "apps.bulk_add", ("web", "ports")),
    ("POST", re.compile(r"^/api/alert-rules/test$"), "settings.alert_rules_test", ("name",)),
    ("POST", re.compile(r"^/api/notify-settings/summary-now$"), "settings.notify_summary_now", ()),
    ("PUT", re.compile(r"^/api/users/(?P<t>[^/]+)$"), "user.update", ("role", "email", "display_name", "access", "scope", "ms365")),
    ("PUT", re.compile(r"^/api/ms365$"), "ms365.update", ("enabled", "tenant_id", "client_id", "redirect_uri")),
    ("DELETE", re.compile(r"^/api/users/(?P<t>[^/]+)$"), "user.delete", ()),
]


def _client_ip():
    fwd = request.headers.get("X-Forwarded-For", "")
    return (fwd.split(",")[0].strip() if fwd else "") or request.remote_addr or ""


def audit(action, target=None, ok=True, status=None, details=None, user=None, role=None):
    audit_service.append_audit({
        "user": user if user is not None else session.get("username", ""),
        "role": role if role is not None else (getattr(g, "role", None) or session.get("role")),
        "ip": _client_ip(), "action": action, "target": target, "ok": ok,
        "status": status, "details": details or {},
    })


@app.after_request
def no_stale_frontend(response):
    """หน้าเว็บ / .js / .css: ให้ browser ถามเซิร์ฟเวอร์ทุกครั้ง (ไฟล์ไม่เปลี่ยน = ตอบ 304 เร็ว)
    กันอาการ "อัปเดตแล้วแต่หน้าเว็บยังเป็นแบบเก่า" ที่ต้องกด Ctrl+F5"""
    if request.method == "GET" and not request.path.startswith("/api/") and "Cache-Control" not in response.headers:
        p = request.path
        if p in ("/", "/settings", "/events", "/apps", "/sensor", "/network", "/ntp", "/analytics", "/login") or p.endswith((".js", ".css", ".html")):
            response.headers["Cache-Control"] = "no-cache"
    return response


@app.after_request
def audit_changes(response):
    if request.method not in ("POST", "PUT", "DELETE") or not request.path.startswith("/api/"):
        return response
    for method, rx, action, fields in _AUDIT_RULES:
        m = rx.match(request.path)
        if method != request.method or not m:
            continue
        body = request.get_json(silent=True) or {}
        details = {k: body.get(k) for k in fields if isinstance(body, dict) and k in body}
        if action == "target.services" and isinstance(body, dict):
            details["count"] = len(body.get("services") or [])
        if action in ("log.ack", "log.unack") and isinstance(body, dict):
            details["count"] = len(body.get("ids") or body.get("fps") or [])
        if action == "user.update" and isinstance(body, dict) and body.get("password"):
            details["password_changed"] = True
        target = m.groupdict().get("t") or (body.get("name") or body.get("username") or body.get("host") or body.get("id")
                                           if isinstance(body, dict) else None)
        audit(action, target, ok=response.status_code < 400, status=response.status_code, details=details)
        break
    return response


# ============================================================
# หน้าเว็บ + ล็อกอิน
# ============================================================

@app.get("/health")
def health():
    """healthcheck ของ docker (ไม่ต้องล็อกอิน)"""
    return jsonify({"status": "ok"})


@app.get("/")
def index():
    """หน้า dashboard (frontend/index.html)"""
    return send_from_directory(STATIC_DIR, "index.html")


@app.get("/login")
def login_page():
    """หน้า login (frontend/login.html) ถ้าล็อกอินอยู่แล้วส่งกลับหน้าแรก"""
    if session.get("authenticated"):
        return redirect("/")

    return send_from_directory(STATIC_DIR, "login.html")


@app.post("/api/login")
def login():
    """รับ {"username","password"} ถูกต้อง -> ตั้ง session"""
    data = request.get_json(silent=True) or {}

    role = check_credentials(data.get("username", ""), data.get("password", ""))
    if not role:
        audit("login", data.get("username", ""), ok=False, status=401, user=str(data.get("username", ""))[:64], role="")
        return jsonify({"error": "invalid_credentials"}), 401

    session.clear()
    session["authenticated"] = True
    session["username"] = data.get("username", "")
    session["role"] = role
    audit("login", session["username"], ok=True, status=200, role=role)

    return jsonify({"status": "ok"})


@app.post("/api/logout")
def logout():
    if session.get("authenticated"):
        audit("logout", session.get("username", ""), ok=True, status=200)
    session.clear()
    return jsonify({"status": "ok"})


@app.get("/api/me")
def current_user():
    """ใครล็อกอินอยู่ (หน้าเว็บโชว์ "Logged in as ...")"""
    if not session.get("authenticated"):
        return jsonify({"authenticated": False}), 401

    role = getattr(g, "role", None) or session.get("role") or "viewer"
    name = session.get("username", "")
    prof = users_service.profile(name, AUTH_USERNAME) or {}
    return jsonify({"authenticated": True, "username": name, "role": role,
                    "display_name": prof.get("display_name") or "", "email": prof.get("email") or "",
                    "access": prof.get("access") or users_service.effective_access(role, None)})


@app.get("/no-access")
def no_access_page():
    """ล็อกอินได้แต่ไม่มีสิทธิ์หน้าไหนเลย"""
    return ("<!doctype html><meta charset=utf-8><title>Central Monitor</title><link rel=stylesheet href=/dashboard.css>"
            "<div class=wrap><section class=card style='margin-top:40px'><h2>ยังไม่มีสิทธิ์เข้าหน้าใด</h2>"
            "<p>ติดต่อผู้ดูแลระบบ (admin) ให้เพิ่มสิทธิ์ใน Settings &gt; User Management</p>"
            "<button onclick=\"fetch('/api/logout',{method:'POST'}).then(()=>location.href='/login')\">Logout</button></section></div>")


# ============================================================
# ผู้ใช้ (admin)
# ============================================================

def _user_error(e):
    return jsonify({"error": "validation", "fields": e.fields}), e.status


@app.get("/api/retention")
def retention_get():
    """อายุการเก็บข้อมูล: log (OpenSearch ISM), ประวัติปัญหา, สถานะเครื่องย้อนหลัง, metrics (อ่านอย่างเดียว)"""
    return jsonify(retention_service.get_settings())


@app.put("/api/retention")
def retention_put():
    ok, out = retention_service.update_settings(request.get_json(silent=True) or {}, session.get("username", ""))
    if not ok:
        return jsonify(out), 400
    return jsonify({**out, "settings": retention_service.get_settings()})


@app.get("/api/users")
def users_list():
    return jsonify({"users": users_service.list_users(), "builtin_admin": AUTH_USERNAME,
                    "roles": list(users_service.ROLES),
                    "pages": {"central": [{"key": k, "label": l} for k, l, _ in users_service.CENTRAL_PAGES],
                              "deploy": [{"key": k, "label": l, "admin": a} for k, l, a in users_service.DEPLOY_PAGES]},
                    "defaults": {"central": list(users_service.DEFAULT_CENTRAL), "deploy": []},
                    "machines": _machine_catalog()})


def _machine_catalog():
    """เครื่องทั้งหมด + กลุ่ม (รวมกลุ่มแม่) ให้เลือกใน User Management > เครื่องที่เห็น"""
    try:
        ts = targets_service.list_targets()
    except (OSError, YAMLError):
        ts = []
    machines = sorted(({"name": t["name"], "group": t.get("group") or "", "type": t.get("type") or "ssh"}
                       for t in ts if t.get("name")), key=lambda x: (x["group"].lower(), x["name"].lower()))
    groups = set()
    for m in machines:
        parts = [p for p in m["group"].split("/") if p]
        groups.update("/".join(parts[:i]) for i in range(1, len(parts) + 1))
    return {"list": machines, "groups": sorted(groups, key=str.lower)}


@app.post("/api/users")
def users_add():
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        return jsonify(users_service.add_user(body, AUTH_USERNAME)), 201
    except UserError as e:
        return _user_error(e)


@app.put("/api/users/<name>")
def users_update(name):
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    if name == session.get("username") and body.get("role") not in (None, "admin"):
        return jsonify({"error": "validation", "fields": {"role": "ลดสิทธิ์ตัวเองไม่ได้"}}), 400
    try:
        user = users_service.update_user(name, {k: body[k] for k in ("role", "password", "email", "display_name", "access", "scope", "ms365")
                                                if k in body})
    except UserError as e:
        return _user_error(e)
    if user is None:
        return jsonify({"error": "not found"}), 404
    return jsonify(user)


@app.delete("/api/users/<name>")
def users_delete(name):
    if name == session.get("username"):
        return jsonify({"error": "ลบบัญชีที่กำลังใช้อยู่ไม่ได้"}), 400
    if not users_service.delete_user(name):
        return jsonify({"error": "not found"}), 404
    return jsonify({"status": "ok"})


@app.get("/users")
def users_page():
    """หน้า User Management (admin): ผู้ใช้ + สิทธิ์รายหน้า Central / Deploy Manager + MS365 + log การเข้าใช้"""
    return send_from_directory(STATIC_DIR, "users.html")


@app.get("/api/ms365")
def ms365_get():
    return jsonify(users_service.get_ms365())


@app.put("/api/ms365")
def ms365_put():
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        return jsonify(users_service.update_ms365(body))
    except UserError as e:
        return _user_error(e)


ACCESS_ACTIONS = ("login", "logout", "deploy.login", "deploy.logout", "deploy.view", "deploy.sso")


@app.get("/api/access-log")
def access_log():
    """การเข้าใช้: login / logout ของ Central + Deploy Manager (login / SSO / เปิดหน้า)  ?user= ?system=central|deploy"""
    who = (request.args.get("user") or "").strip()
    system = request.args.get("system") or ""
    try:
        limit = max(1, min(1000, int(request.args.get("limit") or 300)))
    except ValueError:
        limit = 300
    out = []
    for e in audit_service.read_entries("activity", limit=10000):
        a = e.get("action") or ""
        if a not in ACCESS_ACTIONS:
            continue
        if system == "deploy" and not a.startswith("deploy."):
            continue
        if system == "central" and a.startswith("deploy."):
            continue
        if who and str(e.get("user") or "") != who:
            continue
        out.append(e)
        if len(out) >= limit:
            break
    return jsonify({"entries": out})


# ============================================================
# เครื่อง + metrics
# ============================================================

@app.get("/api/web-status")
def web_status():
    """รายชื่อเครื่องทั้งหมดใน puller.yaml + สถานะ online/offline

    online = Prometheus เห็น up{web="<ชื่อ>"} == 1
    label "web" มาจาก data/prometheus/web-nodes.json ที่ puller สร้าง
    รายชื่อตรงกับหน้า Settings เสมอ (ไม่มีเครื่อง central: เครื่องกลางไม่ใช่ target)
    ยังไม่มีเครื่องเลย -> คืน [] แล้วหน้าเว็บแสดงว่ายังไม่มีเครื่อง
    """
    result = []

    for target in load_web_targets():
        web = target.get("name")

        if not web:
            continue

        value = prom_value(f'up{{web="{web}"}}')

        result.append({"web": web, "status": "online" if value == 1 else "offline"})

    return jsonify(result)


@app.get("/api/alert-settings")
def alert_settings_get():
    """เกณฑ์แจ้งเตือนทั้งระบบ, ระยะเวลาก่อนแจ้งเตือน (admin)"""
    try:
        return jsonify(alert_settings_service.get_settings())
    except (OSError, YAMLError) as e:
        return _config_error(e)


@app.put("/api/alert-settings")
def alert_settings_put():
    try:
        ok, out = alert_settings_service.update_settings(request.get_json(silent=True) or {})
    except (OSError, YAMLError) as e:
        return _config_error(e)
    return jsonify(out), (200 if ok else 400)


@app.get("/api/popup-settings")
def popup_settings_get():
    """ป๊อปอัปแจ้งเตือนบนหน้าเว็บ: เปิดไหม + เรื่องที่แจ้ง (เหมือน Teams) ทุก role อ่านได้"""
    try:
        return jsonify(notify_service.popup_settings())
    except (OSError, YAMLError) as e:
        return _config_error(e)


@app.get("/api/notify-settings")
def notify_settings_get():
    """การแจ้งเตือน Microsoft Teams (admin) ไม่ส่ง webhook URL เต็มกลับไป"""
    try:
        return jsonify(notify_service.get_settings())
    except (OSError, YAMLError) as e:
        return _config_error(e)


@app.put("/api/notify-settings")
def notify_settings_put():
    try:
        ok, out = notify_service.update_settings(request.get_json(silent=True) or {})
    except (OSError, YAMLError) as e:
        return _config_error(e)
    return jsonify(out), (200 if ok else 400)


@app.get("/api/notify-settings/cards")
def notify_cards_get():
    """รูปแบบการ์ด Teams (admin)"""
    try:
        return jsonify(notify_service.get_cards())
    except (OSError, YAMLError) as e:
        return _config_error(e)


@app.put("/api/notify-settings/cards")
def notify_cards_put():
    try:
        ok, out = notify_service.save_cards(request.get_json(silent=True) or {})
    except (OSError, YAMLError) as e:
        return _config_error(e)
    return jsonify(out), (200 if ok else 400)


@app.post("/api/notify-settings/cards/test")
def notify_cards_test():
    body = request.get_json(silent=True) or {}
    ok, msg = notify_service.send_card_test(body.get("cat"), body.get("card"))
    return jsonify({"ok": ok, "message": msg, **({} if ok else {"error": msg})}), (200 if ok else 400)


@app.post("/api/notify-settings/test")
def notify_settings_test():
    """ส่งการ์ดทดสอบไปที่ Teams  body: {webhook_url?} (ไม่ใส่ = ใช้ที่บันทึกไว้)"""
    body = request.get_json(silent=True) or {}
    try:
        ok, msg = notify_service.send_test(body.get("webhook_url") or None)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    return jsonify({"ok": ok, "message": msg, **({} if ok else {"error": msg})}), (200 if ok else 502)


@app.get("/api/ui-order")
def ui_order_get():
    """ลำดับเครื่อง / กลุ่มที่ลากจัดไว้ (ใช้ร่วมกันทุกคน)"""
    return jsonify(ui_order_service.get_order())


@app.put("/api/ui-order")
def ui_order_put():
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    return jsonify(ui_order_service.set_order(body))


def _drop_overview_cache():
    import overview_service
    overview_service._CACHE["data"] = None


@app.post("/api/targets/<name>/group")
def targets_set_group(name):
    """ย้ายเครื่องเข้ากลุ่ม (ลากวางในหน้า Dashboard)  body: {"group": "TQ/IT"}  ว่าง = ไม่มีกลุ่ม (admin)"""
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        out = targets_service.set_target_group(name, body.get("group"))
    except ValidationError as e:
        return _bad_request(e)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    _drop_overview_cache()
    return (jsonify(out), 200) if out else (jsonify({"error": "not found"}), 404)


@app.post("/api/groups/move")
def groups_move():
    """ย้ายกลุ่มทั้งกลุ่ม (กลุ่มย่อย + เครื่อง) ไปไว้ใต้กลุ่มอื่น  body: {"from": "A/B", "parent": "C"}  parent ว่าง = ชั้นบนสุด (admin)"""
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        out = targets_service.move_group(body.get("from"), body.get("parent"))
    except ValidationError as e:
        return _bad_request(e)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    _drop_overview_cache()
    return jsonify(out)


@app.get("/network")
def network_page():
    """หน้า Network & Security (frontend/network.html)"""
    return send_from_directory(STATIC_DIR, "network.html")


@app.get("/api/netsec")
def netsec_overview():
    """ทุกเครื่อง: สรุป firewall / การเชื่อมต่อ / login + เส้น ใครต่อหาใคร + ปลายทางภายนอก"""
    return jsonify(netsec_service.get_overview())


@app.get("/api/netsec/<web>")
def netsec_machine(web):
    """เครื่องเดียว: การเชื่อมต่อขาเข้า/ขาออก, พอร์ตที่เปิดรับ, route, firewall, login, ผลตรวจ"""
    d = netsec_service.get_machine(web)
    return (jsonify(d), 200) if d else (jsonify({"error": "not found"}), 404)


@app.post("/api/netsec/<web>/refresh")
def netsec_refresh(web):
    """สั่ง puller ดึงสถานะเครื่องนี้ทันที"""
    if not any(t.get("name") == web for t in load_web_targets()):
        return jsonify({"error": "not found"}), 404
    targets_service.request_pull(web)
    return jsonify({"ok": True})


@app.get("/ntp")
def ntp_page():
    """หน้า NTP Monitor (frontend/ntp.html)"""
    return send_from_directory(STATIC_DIR, "ntp.html")


@app.get("/api/ntp")
def ntp_overview():
    """NTP server ทั้งหมด (ผลล่าสุด) + เวลาคลาดของทุกเครื่อง Linux + เกณฑ์"""
    try:
        return jsonify(ntp_service.get_overview())
    except (OSError, YAMLError) as e:
        return _config_error(e)


@app.get("/api/ntp/history")
def ntp_history():
    """?server=<ชื่อ>&range=1h|6h|24h|3d|7d|30d  กราฟ offset / RTT / up / stratum ของ server
       ไม่ใส่ server = กราฟเวลาคลาดของทุกเครื่อง Linux"""
    rk = request.args.get("range", "24h")
    name = request.args.get("server")
    if not name:
        return jsonify(ntp_service.machines_history(rk))
    d = ntp_service.server_history(name, rk)
    return (jsonify(d), 200) if d else (jsonify({"error": "not found"}), 404)


def _ntp_write(fn, *args, created=False):
    try:
        if request.method != "DELETE" and _json_body() is None:
            return jsonify({"error": "ต้องส่งเป็น JSON"}), 400
        ok, out = fn(*args)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    if ok:
        return jsonify(out), (201 if created else 200)
    return jsonify(out), out.pop("status", 400)


@app.post("/api/ntp/servers")
def ntp_add():
    return _ntp_write(lambda: ntp_service.add_server(_json_body()), created=True)


@app.put("/api/ntp/servers/<name>")
def ntp_update(name):
    return _ntp_write(lambda: ntp_service.update_server(name, _json_body()))


@app.delete("/api/ntp/servers/<name>")
def ntp_delete(name):
    return _ntp_write(lambda: ntp_service.delete_server(name))


@app.put("/api/ntp/settings")
def ntp_settings():
    return _ntp_write(lambda: ntp_service.update_settings(_json_body()))


# ============================================================
# User Analytics (/analytics): สถิติการค้นหาจาก Nginx access log · admin เท่านั้น (_required_role)
# ข้อมูล: data/state/search_analytics.db (puller/search_analytics.py เขียน) · ที่นี่อ่านอย่างเดียว
# ============================================================

def _analytics(fn):
    try:
        out = fn()
    except analytics_service.ValidationError as e:
        return jsonify({"errors": e.errors}), 400
    except (OSError, YAMLError) as e:
        return _config_error(e)
    except ValueError:
        return jsonify({"error": "ค่าที่ส่งมาไม่ถูกต้อง"}), 400
    return (jsonify(out), 200) if out is not None else (jsonify({"error": "not found"}), 404)


@app.get("/analytics")
def analytics_page():
    return send_from_directory(STATIC_DIR, "analytics.html")


@app.get("/api/analytics/overview")
def analytics_overview():
    a = request.args
    return _analytics(lambda: analytics_service.overview(a.get("from"), a.get("to")))


@app.get("/api/analytics/users")
def analytics_users():
    a = request.args
    return _analytics(lambda: analytics_service.users(a.get("from"), a.get("to"), a.get("search", ""), a.get("sort", "total"),
                                                      a.get("page", 1), a.get("pageSize", 50)))


@app.get("/api/analytics/user")
def analytics_user():
    """?key=ip:1.2.3.4&from&to  (key อยู่ใน query เพราะมี : และ . )"""
    a = request.args
    return _analytics(lambda: analytics_service.user_detail(a.get("key", ""), a.get("from"), a.get("to")))


@app.get("/api/analytics/user/history")
def analytics_user_history():
    a = request.args
    return _analytics(lambda: analytics_service.user_history(a.get("key", ""), a.get("page", 1), a.get("pageSize", 50), a.get("kind", "search")))


@app.get("/api/analytics/keywords/top")
def analytics_keywords():
    a = request.args
    return _analytics(lambda: analytics_service.top_keywords(a.get("from"), a.get("to"), a.get("category"), a.get("limit", 20)))


@app.get("/api/analytics/monthly")
def analytics_months():
    return _analytics(analytics_service.month_list)


@app.get("/api/analytics/monthly/<month>")
def analytics_month(month):
    a = request.args
    return _analytics(lambda: analytics_service.month_detail(month, a.get("page", 1), a.get("pageSize", 50)))


@app.get("/api/analytics/periods")
def analytics_periods():
    """เดือนที่มีข้อมูล + เดือนล่าสุดที่ครบเดือน (หน้า รายเดือน)"""
    return _analytics(analytics_service.periods)


@app.get("/api/analytics/summaries")
def analytics_summaries():
    """สรุปประจำเดือนทุกเดือน (เก็บถาวร ดูย้อนหลัง)"""
    return _analytics(analytics_service.summaries)


@app.get("/api/analytics/summary/<month>")
def analytics_summary(month):
    return _analytics(lambda: analytics_service.summary(month))


@app.get("/api/analytics/report")
def analytics_report():
    """เดือนเดียว (from=to=YYYY-MM) / ช่วงเดือน / ทั้งหมด (from=all)"""
    a = request.args
    return _analytics(lambda: analytics_service.report(a.get("from"), a.get("to"), a.get("top", 10)))


@app.get("/api/analytics/compare")
def analytics_compare():
    a = request.args
    return _analytics(lambda: analytics_service.compare([m for m in a.get("months", "").split(",") if m], a.get("top", 5)))


@app.get("/api/analytics/rank/users")
def analytics_rank_users():
    a = request.args
    return _analytics(lambda: analytics_service.rank_users(a.get("from"), a.get("to"), a.get("search", ""), a.get("sort", "total"),
                                                           a.get("page", 1), a.get("pageSize", 50)))


@app.get("/api/analytics/rank/companies")
def analytics_rank_companies():
    a = request.args
    return _analytics(lambda: analytics_service.rank_companies(a.get("from"), a.get("to"), a.get("search", ""), a.get("sort", "total"),
                                                               a.get("page", 1), a.get("pageSize", 50)))


@app.get("/api/analytics/company")
def analytics_company():
    a = request.args
    return _analytics(lambda: analytics_service.company_detail(a.get("jid", ""), a.get("from"), a.get("to")))


@app.get("/api/analytics/user/companies")
def analytics_user_companies():
    a = request.args
    return _analytics(lambda: analytics_service.user_companies(a.get("key", ""), a.get("from"), a.get("to")))


@app.get("/api/analytics/sync")
def analytics_sync_status():
    return _analytics(analytics_service.sync_status)


@app.post("/api/analytics/sync")
def analytics_sync():
    ok, msg = analytics_service.request_sync(session.get("username", ""))
    audit("analytics.sync", ok=ok, details={"message": msg})
    return jsonify({"ok": ok, "message": msg}), (202 if ok else 409)


@app.get("/api/analytics/settings")
def analytics_settings():
    return _analytics(analytics_service.get_settings)


@app.put("/api/analytics/settings")
def analytics_settings_save():
    body = _json_body()
    if body is None:
        return jsonify({"error": "ต้องส่งเป็น JSON"}), 400
    r = _analytics(lambda: analytics_service.update_settings(body))
    audit("analytics.settings", ok=r[1] == 200,
          details={k: body.get(k) for k in ("enabled", "interval_minutes", "retention_days") if k in body}
          | ({"sources": [s.get("path") for s in body.get("sources") or [] if isinstance(s, dict)]} if "sources" in body else {}))
    return r


@app.get("/api/analytics/browse")
def analytics_browse():
    return _analytics(lambda: analytics_service.browse(request.args.get("path")))


@app.get("/api/analytics/export/<kind>")
def analytics_export(kind):
    from flask import Response
    a = request.args
    try:
        if kind == "users":
            name, body = analytics_service.export_users(a.get("from"), a.get("to"))
        elif kind == "monthly":
            name, body = analytics_service.export_month(a.get("month", ""))
        elif kind == "summary":
            name, body = analytics_service.export_summary(a.get("month", ""))
        elif kind in ("rank-users", "rank-companies"):
            name, body = analytics_service.export_rank(kind, a.get("from"), a.get("to"))
        else:
            return jsonify({"error": "not found"}), 404
    except analytics_service.ValidationError as e:
        return jsonify({"errors": e.errors}), 400
    if not name:
        return jsonify({"error": "not found"}), 404
    audit("analytics.export", target=name, details={"kind": kind})
    return Response(body, mimetype="text/csv", headers={"Content-Disposition": f'attachment; filename="{name}"'})


@app.get("/apps")
def apps_page():
    """หน้า Apps & Web (frontend/apps.html)"""
    return send_from_directory(STATIC_DIR, "apps.html")


@app.get("/api/apps")
def apps_list():
    """โปรแกรม / เว็บ / พอร์ต ที่เฝ้าดู + สถานะ"""
    try:
        return jsonify(apps_service.list_apps(request.args.get("web") or None, with_stats=request.args.get("stats") != "0"))
    except (OSError, YAMLError) as e:
        return _config_error(e)


@app.post("/api/apps")
def apps_add():
    try:
        body = _json_body()
        if body is None:
            return jsonify({"error": "ต้องส่งเป็น JSON"}), 400
        ok, out = apps_service.add_app(body)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    return jsonify(out), (201 if ok else 400)


@app.get("/api/apps/<rule_id>/detail")
def apps_detail(rule_id):
    """หน้ารายละเอียด Monitor: สถานะ + กราฟเวลาตอบ / ขึ้น-ลง + uptime + ประวัติปัญหา  ?web=&range=1h|24h|7d|30d"""
    try:
        d = apps_service.detail(rule_id, request.args.get("web") or None, request.args.get("range") or "24h")
    except (OSError, YAMLError) as e:
        return _config_error(e)
    if d is None:
        return jsonify({"error": "ไม่พบรายการนี้"}), 404
    return jsonify(d)


@app.post("/api/apps/bulk")
def apps_bulk():
    """เฝ้าดูหลายเว็บบนเครื่องเดียว  body: {web, ports: [...]}"""
    body = _json_body()
    if body is None:
        return jsonify({"error": "ต้องส่งเป็น JSON"}), 400
    try:
        ok, out = apps_service.bulk_add(body)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    return jsonify(out), (201 if ok else 400)


@app.get("/api/apps/suggest")
def apps_suggest():
    """ชื่อที่เลือกได้ในฟอร์มเพิ่ม (โปรแกรม / พอร์ต / container / service / เว็บบนเครื่อง)"""
    web = request.args.get("web") or ""
    if _known_target(web) is None:
        return jsonify({"items": []})
    return jsonify({"items": apps_service.suggest(web, request.args.get("type") or "")})


@app.put("/api/apps/<rule_id>")
def apps_update(rule_id):
    body = _json_body()
    if body is None:
        return jsonify({"error": "ต้องส่งเป็น JSON"}), 400
    try:
        ok, out = apps_service.update_app(rule_id, body)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    return jsonify(out), (200 if ok else 404 if out.get("error") == "ไม่พบรายการนี้" else 400)


@app.delete("/api/apps/<rule_id>")
def apps_delete(rule_id):
    try:
        ok, out = apps_service.delete_app(rule_id)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    return jsonify(out), (200 if ok else 404 if out.get("error") == "ไม่พบรายการนี้" else 400)


def _who():
    """(ชื่อผู้ใช้, role) ของ request นี้"""
    return session.get("username", ""), (getattr(g, "role", None) or session.get("role") or "viewer")


@app.get("/api/alert-rules")
def alert_rules_get():
    """กฎแจ้งเตือนที่สร้างเอง + รายการ metric / เครื่อง / กลุ่ม ให้ฟอร์มเลือก (admin)"""
    try:
        return jsonify(alert_rules_service.list_rules(*_who()))
    except (OSError, YAMLError) as e:
        return _config_error(e)


@app.put("/api/alert-rules")
def alert_rules_put():
    """บันทึกกฎทั้งรายการ  body: {rules: [...]}"""
    try:
        ok, out = alert_rules_service.save_rules(request.get_json(silent=True) or {}, *_who())
    except (OSError, YAMLError) as e:
        return _config_error(e)
    return jsonify(out), (200 if ok else 400)


@app.post("/api/alert-rules/test")
def alert_rules_test():
    """ส่งการ์ดตัวอย่างของกฎไป Teams"""
    try:
        status, data = alert_rules_service.send_test(request.get_json(silent=True) or {}, *_who())
    except (OSError, YAMLError) as e:
        return _config_error(e)
    return jsonify(data), status


@app.post("/api/alert-rules/preview")
def alert_rules_preview():
    """ทดลองกฎ 1 ข้อกับทุกเครื่อง ณ ตอนนี้ (ไม่บันทึก)"""
    status, data = alert_rules_service.preview(request.get_json(silent=True) or {})
    return jsonify(data), status


@app.post("/api/notify-settings/summary-now")
def notify_summary_now():
    """ส่งการ์ดสรุปสถานะทุกเครื่องไป Teams ตอนนี้ (ผ่าน puller)"""
    try:
        ok, msg = notify_service.request_summary()
    except (OSError, YAMLError) as e:
        return _config_error(e)
    return jsonify({"ok": ok, "message": msg, **({} if ok else {"error": msg})}), (200 if ok else 400)


# ============================================================
# Machine details (แท็บ Performance / Hardware / System / Bottleneck)
# ============================================================

_HOST_CACHE = {}        # (kind, web) -> (หมดอายุเมื่อ, data)
HOST_TTL = {"performance": 15, "hardware": 300, "system": 60, "software": 60}


def _host_cached(kind, web, fn):
    now = time.time()
    hit = _HOST_CACHE.get((kind, web))
    if hit and hit[0] > now:
        return hit[1]
    data = fn()
    if len(_HOST_CACHE) > 2000:
        _HOST_CACHE.clear()
    _HOST_CACHE[(kind, web)] = (now + HOST_TTL[kind], data)
    return data


def _known_target(web):
    if web == "central":
        return {"name": "central"}
    return next((t for t in load_web_targets() if t.get("name") == web), None)


@app.get("/api/host/<web>/<kind>")
def host_detail(web, kind):
    """kind = performance | hardware | system | bottleneck   ค่าที่ไม่มี = null + รายการ unsupported"""
    target = _known_target(web)
    if target is None:
        return jsonify({"error": "not found"}), 404
    if kind == "bottleneck":
        rows = [s for s in sensors_service.get_sensors(web=web)["sensors"] if s.get("kind") == "bottleneck"]
        return jsonify({"web": web, "bottlenecks": rows,
                        "options": sensors_service.load_sensors().get("options")})
    if kind in WIN_KINDS:
        return _win_live(web, target, kind)
    fns = {"performance": lambda: host_details.performance(web),
           "hardware": lambda: host_details.hardware(web, target),
           "system": lambda: host_details.system(web, target),
           "software": lambda: host_details.software(web)}
    if kind not in fns:
        return jsonify({"error": "unknown kind"}), 404
    try:
        data = _host_cached(kind, web, fns[kind])
    except Exception as e:
        print(f"[HOST] {kind} {web}: {e!r}")
        return jsonify({"error": f"อ่านข้อมูลจาก Prometheus ไม่ได้: {e}"}), 502
    if data is None:
        return jsonify({"error": "ไม่มีการตั้งค่า metrics ของเครื่องนี้"}), 404
    return jsonify(data)


@app.get("/api/overview")
def overview():
    """ตาราง Server Status ด้านบนของ dashboard (ดู overview_service.py)"""
    data = get_overview()
    sc = _machine_scope()
    if sc:                                         # เครื่องที่เห็น: ตัวเลขรวม / กลุ่ม นับเฉพาะเครื่องที่เห็น
        import overview_service
        servers = [x for x in data.get("servers", []) if x.get("web") in sc[0]]
        groups = {}
        for x in servers:
            groups.setdefault((x.get("group") or "").split("/")[0] or "(no group)", []).append(x)
        data = {**data, **overview_service._counts(servers), "servers": servers,
                "groups": [{"group": k, **overview_service._counts(v)} for k, v in sorted(groups.items())]}
    return jsonify(data)


_LIVE_CACHE = {}        # web -> (หมดอายุเมื่อ, status, data)
LIVE_TTL = 20

# แท็บ Services / Task Scheduler / Programs ของเครื่อง Windows: ดึงสดผ่าน puller (ไม่เก็บ) cache สั้น ๆ กันกดรัว
WIN_KINDS = {"win-services": 30, "win-tasks": 60, "win-programs": 15}
_WIN_CACHE = {}


def _win_live(web, target, kind):
    if str(target.get("type") or "ssh") != "winrm":
        return jsonify({"error": "ใช้ได้กับเครื่อง Windows เท่านั้น"}), 400
    params = {"target": target.get("name") or resolve_web_name(web)}
    if kind == "win-tasks" and request.args.get("ms") in ("1", "true"):
        params["ms"] = "1"
    key = (kind, web, params.get("ms", ""))
    now = time.time()
    hit = _WIN_CACHE.get(key)
    if hit and hit[0] > now and request.args.get("force") != "1":
        return jsonify(hit[2]), hit[1]
    try:
        status, data = puller_get("/" + kind, params, timeout=60)
    except Exception as e:  # noqa: BLE001
        status, data = 502, {"error": f"ติดต่อ puller ไม่ได้: {e}"}
    if len(_WIN_CACHE) > 500:
        _WIN_CACHE.clear()
    if status == 200:
        _WIN_CACHE[key] = (now + WIN_KINDS[kind], status, data)
    return jsonify(data), status


@app.get("/api/live-processes")
def live_processes():
    """CPU ต่อ core + process ที่รันบนแต่ละ core + top memory ของเครื่อง ณ ตอนนี้ (ไม่เก็บ)"""
    web = request.args.get("web", "")
    if not web:
        return jsonify({"error": "web required"}), 400

    now = time.time()
    cached = _LIVE_CACHE.get(web)
    if cached and cached[0] > now:
        return jsonify(cached[2]), cached[1]

    try:
        status, data = puller_get("/processes", {"target": resolve_web_name(web)})
    except Exception as e:
        status, data = 502, {"error": f"ติดต่อ puller ไม่ได้: {e}"}

    _LIVE_CACHE[web] = (now + LIVE_TTL, status, data)
    return jsonify(data), status


@app.get("/api/metrics")
def metrics():
    web = request.args.get("web", "web-01")
    return jsonify(get_current_metrics(web))


@app.get("/api/metrics/history")
def metrics_history():
    """กราฟย้อนหลัง

    Query: web, start, end (unix วินาที; end ปริยาย = ตอนนี้, start ปริยาย = end - 15 นาที)
    step คำนวณให้ได้ประมาณ 120 จุดต่อกราฟ (อย่างน้อย 15 วินาที)
    """
    web = request.args.get("web", "web-01")

    try:
        end = float(request.args.get("end") or time.time())
        start = float(request.args.get("start") or (end - 900))
    except ValueError:
        return jsonify({"error": "invalid range"}), 400

    if end <= start or end - start > MAX_HISTORY_SECONDS:
        return jsonify({"error": "invalid range"}), 400

    step = max(15, int((end - start) / 120))

    # set = ชุดกราฟ (main/cpu/io/net/load) ; compare=1 = แนบ "เมื่อวานเวลาเดียวกัน"
    name = request.args.get("set", "main")
    if name not in HISTORY_SETS:
        return jsonify({"error": "invalid set"}), 400
    names = HISTORY_SETS[name]

    out = {
        "web": web,
        "set": name,
        "start": start,
        "end": end,
        "step": step,
        "series": get_metrics_history(web, start, end, step, names),
    }
    if request.args.get("compare") == "1":
        out["compare"] = get_metrics_history(web, start, end, step, names, shift=86400)
    if name == "load":
        out["cores"] = get_cpu_cores(web)
    return jsonify(out)


def _range_args():
    """start/end (unix วินาที) จาก query string ไม่ใส่ = None (ไม่จำกัด)"""
    def num(key):
        try:
            v = request.args.get(key)
            return float(v) if v not in (None, "") else None
        except ValueError:
            return None
    return num("start"), num("end")


@app.get("/api/log-markers")
def log_markers():
    """จุด ERROR/WARN สำหรับวางบนเส้นเวลาของกราฟ  Query: web, start, end (unix วินาที)"""
    web = request.args.get("web", "web-01")
    start, end = _range_args()
    return jsonify(get_log_markers(web, start, end))


@app.get("/api/summary")
def summary():
    """ข้อมูลรวมของเครื่องสำหรับแถบด้านบนของ dashboard"""
    web = request.args.get("web", "web-01")

    current = get_current_metrics(web)
    config = get_web_prometheus_config(web)

    up = prom_value(f'up{{job="{config["job"]}"}}') if config else None

    # สถานะเดียวกับตาราง WEB status: ใช้ผลของ sensor (รวม ping / disk latency / bottleneck) ถ้ามี
    state = classify_state(current)
    try:
        worst = (sensors_service.target_states().get(web) or {}).get("worst")
        state = {"down": "DOWN", "error": "PROBLEM", "warning": "WARNING", "unknown": "WARNING",
                 "ok": "HEALTHY"}.get(worst, state)
    except Exception as e:
        print(f"[SUMMARY] sensor state {web}: {e!r}")

    return jsonify({
        "web": web,
        "status": "online" if up == 1 else "offline",
        "last_pull": last_pull_time(web),
        "problem_count": get_problem_count(web),
        "errors_15m": get_errors_15m(web),
        "problem_kinds": get_problem_count(web, kinds=True),      # จำนวนชนิด (1 ปัญหา = 1) ข้างจำนวนบรรทัด
        "errors_15m_kinds": get_errors_15m(web, kinds=True),
        "current_state": state,
        "metrics": current,
    })


# ============================================================
# log
# ============================================================

@app.get("/api/problems")
def problems():
    """รายการ log ของเครื่อง (ใหม่ -> เก่า) size ปริยาย 200 สูงสุด 1000
    web=all (หรือว่าง) = log ของทุกเครื่องรวมกัน

    ตัวกรอง (ไม่ใส่ = ทั้งหมด)
        level=ERROR,WARN   เฉพาะระดับที่เลือก (ERROR / WARN / INFO)
        type=application   เฉพาะชนิด log (resource log.source: application / loginuser / logapp / other)
    """
    web = request.args.get("web", "all")

    try:
        size = min(int(request.args.get("size", "200")), 1000)
    except Exception:
        size = 200

    start, end = _range_args()

    return jsonify(get_logs(
        web,
        size,
        levels=request.args.get("level", ""),
        types=request.args.get("type", ""),
        start=start,
        end=end,
        with_metrics=request.args.get("with_metrics") == "1",
        include_acked=request.args.get("acked") == "1",
    ))


@app.get("/api/logs/grouped")
def logs_grouped():
    """รายการ log แบบรวมกลุ่ม (1 ปัญหา = 1 แถว ตาม fingerprint) ตัวกรองเหมือน /api/problems
    แต่ละแถว: fp, level, sample (บรรทัดล่าสุด), count, first, last, machines, webs, types"""
    web = request.args.get("web", "all")
    try:
        size = min(int(request.args.get("size", "200")), 1000)
    except Exception:
        size = 200
    start, end = _range_args()
    return jsonify(get_grouped_logs(web, size, levels=request.args.get("level", ""), types=request.args.get("type", ""),
                                    start=start, end=end, include_acked=request.args.get("acked") == "1"))


@app.post("/api/logs/ack")
def logs_ack():
    """รับทราบ log (ไม่ซ่อน: แสดงป้าย ACK, ไม่นับเป็นปัญหาใหม่)  body: {"ids": [...]} หรือ {"fps": [...], "scope": เครื่องของตาราง} + note, web"""
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    ids, limit = body.get("ids"), log_ack_service.MAX_PER_REQUEST
    if body.get("fps"):                     # แบบรวมกลุ่ม: ทุกบรรทัดที่มีอยู่ของปัญหาที่เลือก
        from logs_service import MAX_FP_ACK, ids_for_fps
        ids, limit = list(ids or []) + ids_for_fps(body.get("scope"), body.get("fps")), MAX_FP_ACK
    try:
        n = log_ack_service.acknowledge(ids, session.get("username", ""), body.get("note"), body.get("web"), limit=limit)
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    return jsonify({"acknowledged": n})


@app.post("/api/logs/ack-fp")
def logs_ack_fp():
    """รับทราบทั้งกลุ่ม (ทุกบรรทัดที่ fp ตรง รวมบรรทัดที่จะเข้ามาใหม่) จนหมดเวลา
    body: {"fp": "...", "hours": 1 | 24 | 168, "note": "...", "web": ""(ทุกเครื่อง) | "web-01,web-02"}"""
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        a = log_ack_service.ack_fp(body.get("fp"), session.get("username", ""), body.get("note"),
                                   body.get("hours", 24), body.get("web"))
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    return jsonify({"acknowledged": a})


@app.post("/api/logs/unack-fp")
def logs_unack_fp():
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    return jsonify({"removed": log_ack_service.unack_fp(body.get("fp"))})


@app.post("/api/logs/unack")
def logs_unack():
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    ids = body.get("ids") or []
    if body.get("fps"):
        from logs_service import ids_for_fps
        ids = list(ids) + ids_for_fps(body.get("scope"), body.get("fps"))
        for fp in body.get("fps") or []:              # ack แบบเดิม (ตาม fp จนหมดเวลา) ของปัญหานี้ด้วย
            log_ack_service.unack_fp(fp)
    return jsonify({"removed": log_ack_service.unacknowledge(ids)})


@app.get("/api/log-stats")
def log_stats():
    """จำนวน log ของเครื่องแยกตาม level และ type (นับจากชุดเดียวกับ /api/problems)  web=all = ทุกเครื่อง"""
    web = request.args.get("web", "all")
    start, end = _range_args()
    return jsonify(get_log_stats(web, start, end))


@app.get("/api/info-logs")
def info_logs():
    """INFO สดจากเครื่อง เฉพาะตอนผู้ใช้กดปุ่ม (ไม่เก็บ / ไม่ cache)"""
    web = request.args.get("web", "")
    if not web:
        return jsonify({"error": "web required"}), 400

    try:
        lines = max(1, min(int(request.args.get("lines", "500")), 5000))
    except ValueError:
        lines = 500

    start, end = _range_args()

    try:
        return jsonify(get_info_logs(
            web, lines, source=request.args.get("source") or None, start=start, end=end
        ))
    except Exception as e:
        print(f"[INFO LOGS ERROR] web={web} error={e!r}")
        return jsonify({"error": f"ดึง INFO log จาก puller ไม่ได้: {e}"}), 502


# ============================================================
# Sensor + System log + Activity log (หน้า /events และป้ายบนหัวหน้าเว็บ)
# ============================================================

@app.get("/events")
def events_page():
    return send_from_directory(STATIC_DIR, "events.html")


@app.post("/api/sensors/ack")
def sensors_ack():
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        ack = sensors_service.acknowledge(str(body.get("id", "")), session.get("username", ""), body.get("note"))
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    return jsonify(ack)


@app.post("/api/sensors/unack")
def sensors_unack():
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    if not sensors_service.unacknowledge(str(body.get("id", ""))):
        return jsonify({"error": "not acknowledged"}), 404
    return jsonify({"status": "ok"})


@app.get("/api/incidents")
def incidents():
    """ปัญหาที่เกิดแล้ว (หายแล้ว + ยังเป็นอยู่)  hours = ย้อนหลังกี่ชั่วโมง (ปริยาย 24, สูงสุด 90 วัน)"""
    try:
        hours = max(1.0, min(float(request.args.get("hours", "24")), 90 * 24))
    except ValueError:
        hours = 24
    return jsonify({"hours": hours, "incidents": sensors_service.get_incidents(
        hours, web=request.args.get("web") or None,
        include_ongoing=request.args.get("ongoing", "1") == "1")})


@app.get("/api/sensors/history")
def sensors_history():
    data = sensors_service.get_history(request.args.get("id", ""), request.args.get("range", "24h"))
    if data is None:
        return jsonify({"error": "not found"}), 404
    return jsonify(data)


@app.get("/api/overview/history")
def overview_history_get():
    """กราฟภาพรวมทุกเครื่องย้อนหลัง (Status & Logs > Overview)  range = 2d | 30d | 365d"""
    return jsonify(overview_history.get_history(request.args.get("range", "2d")))


@app.get("/api/sensors/detail")
def sensors_detail():
    """หน้า sensor แบบ PRTG (/sensor?id=...)"""
    d = sensors_service.get_detail(request.args.get("id", ""))
    return (jsonify(d), 200) if d else (jsonify({"error": "not found"}), 404)


@app.get("/sensor")
def sensor_page():
    return send_from_directory(STATIC_DIR, "sensor.html")


@app.get("/api/sensors")
def sensors():
    statuses = [s.strip() for s in request.args.get("status", "").split(",") if s.strip()]
    return jsonify(sensors_service.get_sensors(
        statuses, web=request.args.get("web") or None, history=request.args.get("history") == "1"))


def _float_arg(key):
    try:
        v = request.args.get(key)
        return float(v) if v not in (None, "") else None
    except ValueError:
        return None


@app.get("/api/events")
def events():
    kind = request.args.get("kind", "system")
    if kind not in ("system", "activity"):
        return jsonify({"error": "kind must be system or activity"}), 400
    try:
        limit = max(1, min(int(request.args.get("limit", "300")), 2000))
    except ValueError:
        limit = 300
    return jsonify({"kind": kind, "entries": audit_service.read_entries(
        kind, limit=limit, since=_float_arg("since"), query=request.args.get("q"),
        level=request.args.get("level") or None)})


@app.get("/api/events/summary")
def events_summary():
    """ตัวเลขบนป้าย: sensor แต่ละสถานะ + จำนวน log ใหม่กว่าเวลาที่ผู้ใช้เปิดดูล่าสุด (browser ส่งมา)"""
    sc = _machine_scope()
    out = {"sensors": sensors_service.summary(sc[0] if sc else None),
           "new_system": audit_service.count_since("system", _float_arg("since_system") or 0)}
    if role_at_least(getattr(g, "role", None), "admin"):
        out["new_activity"] = audit_service.count_since("activity", _float_arg("since_activity") or 0)
    return jsonify(out)


@app.get("/api/logs/search")
def logs_search():
    """ค้นข้อความใน log  q = คำค้น, web = เครื่อง (ว่าง = ทุกเครื่อง), level / type / start / end เหมือน /api/problems"""
    start, end = _range_args()
    try:
        size = min(int(request.args.get("size", "300")), 1000)
    except ValueError:
        size = 300
    try:
        return jsonify(search_logs(
            request.args.get("q", ""),
            web=request.args.get("web") or None,
            levels=request.args.get("level", ""),
            types=request.args.get("type", ""),
            start=start, end=end, size=size,
        ))
    except Exception as e:
        print(f"[SEARCH ERROR] {e!r}")
        return jsonify({"error": f"ค้นหาไม่สำเร็จ: {e}"}), 502


@app.get("/api/problems/detail")
def problem_detail():
    """log 1 รายการ + สถานะเครื่อง ณ เวลาที่ log เกิด (ใช้ history ของ puller)"""
    web = request.args.get("web", "web-01")
    entry = get_log_detail(web, request.args.get("id", ""))

    if entry is None:
        return jsonify({"error": "not found"}), 404

    return jsonify(entry)


# ============================================================
# Settings: จัดการ targets ใน puller.yaml
# ============================================================

def _json_body():
    """บังคับ Content-Type: application/json (ฟอร์มข้ามเว็บส่งแบบนี้ไม่ได้ = กัน CSRF อีกชั้น)"""
    if not request.is_json:
        return None
    return request.get_json(silent=True)


def _config_error(e):
    """อ่าน/เขียน config/puller.yaml ไม่ได้ (ไม่มีไฟล์ / สิทธิ์ไม่พอ / YAML เสีย) -> ข้อความที่อ่านรู้เรื่อง

    เดิมได้แค่ "INTERNAL SERVER ERROR" ไม่รู้ว่าพังที่ไหน หน้า Settings แสดงค่า error นี้ให้เลย
    """
    print(f"[CONFIG ERROR] {type(e).__name__}: {e}")
    return jsonify({
        "error": f"อ่าน/เขียน config/puller.yaml ไม่ได้ ({type(e).__name__}: {e}) "
                 f"- ตรวจว่ามีไฟล์ อ่านได้ และ YAML ถูกต้อง"
    }), 500


def _bad_request(exc):
    return jsonify({"error": "validation", "fields": exc.fields}), exc.status


@app.get("/settings")
def settings_page():
    """หน้า Settings (frontend/settings.html)"""
    return send_from_directory(STATIC_DIR, "settings.html")


@app.get("/api/targets")
def targets_list():
    try:
        targets = targets_service.list_targets()
    except (OSError, YAMLError) as e:
        return _config_error(e)
    return jsonify({
        "targets": targets,
        "public_key": targets_service.public_key(),
    })


@app.post("/api/targets")
def targets_add():
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        return jsonify(targets_service.add_target(body)), 201
    except ValidationError as e:
        return _bad_request(e)
    except (OSError, YAMLError) as e:
        return _config_error(e)


@app.put("/api/targets/<name>")
def targets_update(name):
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        if _who()[1] == "admin":
            result = targets_service.update_target(name, body)
        else:                                       # operator: เฉพาะการแจ้งเตือน + log
            result = targets_service.update_monitoring(name, body)
    except ValidationError as e:
        return _bad_request(e)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    if result is None:
        return jsonify({"error": "not found"}), 404
    return jsonify(result)


@app.delete("/api/targets/<name>")
def targets_delete(name):
    try:
        deleted = targets_service.delete_target(name)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    if not deleted:
        return jsonify({"error": "not found"}), 404
    return jsonify({"status": "ok"})


@app.post("/api/targets/<name>/deploy-key")
def targets_deploy_key(name):
    """วาง public key ลงเครื่อง target (เข้าด้วยรหัสผ่านครั้งเดียว ไม่เก็บรหัส) ดู targets_service.deploy_key"""
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        result = targets_service.deploy_key(name, body)
    except ValidationError as e:
        return _bad_request(e)
    if result is None:
        return jsonify({"error": "not found"}), 404
    return jsonify(result)


@app.post("/api/targets/host-key")
def targets_host_key():
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        keys = targets_service.scan_host_key(str(body.get("host", "")).strip(), body.get("port"))
    except ValidationError as e:
        return _bad_request(e)
    return jsonify({"keys": [{"type": k["type"], "fingerprint": k["fingerprint"]} for k in keys]})


@app.post("/api/targets/winrm-cert")
def targets_winrm_cert():
    """Scan certificate: thumbprint ของใบรับรอง WinRM HTTPS (puller ต่อไปอ่าน ไม่ส่งรหัสผ่าน)"""
    body = _json_body() or {}
    host = str(body.get("host") or "").strip()
    if not targets_service._valid_host(host):
        return jsonify({"error": "invalid host", "fields": {"host": "ต้องเป็น IP หรือชื่อโดเมนที่ถูกต้อง"}}), 400
    try:
        status, data = puller_get("/winrm-cert", {"host": host, "port": int(body.get("port") or 5986)}, timeout=20)
    except (OSError, ValueError) as e:
        return jsonify({"error": f"ติดต่อ central-puller ไม่ได้: {e}"}), 502
    return jsonify(data), status


@app.post("/api/targets/winrm-test")
def targets_winrm_test():
    """ทดสอบเชื่อมต่อเครื่อง Windows ด้วยค่าที่กรอก (รหัสว่าง + name = ใช้รหัสที่บันทึกไว้)  รหัสไม่ถูกบันทึก"""
    body = _json_body() or {}
    host = str(body.get("host") or "").strip()
    if not targets_service._valid_host(host):
        return jsonify({"ok": False, "error": "Host ไม่ถูกต้อง"}), 400
    req = {"host": host, "port": body.get("port") or 5986, "user": str(body.get("user") or "cm-monitor"),
           "password": str(body.get("password") or ""), "name": str(body.get("name") or ""),
           "thumbprint": targets_service.norm_thumbprint(body.get("thumbprint"))}
    try:
        status, data = puller_post("/winrm-test", req, timeout=60)
    except (OSError, ValueError) as e:
        return jsonify({"ok": False, "error": f"ติดต่อ central-puller ไม่ได้: {e}"}), 502
    return jsonify(data), (200 if status == 200 else 502)


@app.post("/api/targets/node-exporter-test")
def targets_node_exporter_test():
    """ทดสอบ node_exporter ด้วยค่าที่กรอกในฟอร์ม (ยังไม่ต้องบันทึก) · name ของเครื่องที่บันทึกแล้ว = ดูสถานะใน Prometheus ด้วย"""
    import node_exporter_test
    body = _json_body() or {}
    host = str(body.get("host") or "").strip()
    prom = body.get("prometheus") if isinstance(body.get("prometheus"), dict) else {}
    if not prom.get("instance") and not targets_service._valid_host(host):
        return jsonify({"ok": False, "steps": [{"step": "config", "ok": False, "message": "ใส่ Host หรือช่อง node_exporter ก่อน"}]}), 400
    name = str(body.get("name") or "").strip()
    saved = bool(name) and any(t.get("name") == name for t in targets_service.list_targets())
    job = str(prom.get("job") or "").strip() or (f"{name}-node" if name else "")
    return jsonify(node_exporter_test.run(host, prom, job=job, saved=saved))


@app.get("/api/targets/windows-setup.zip")
def targets_windows_setup():
    """ชุดติดตั้งสำหรับเครื่อง Windows: .bat / .ps1 / module + cm-monitor-config.txt ที่กรอก CentralIP / LogPaths ให้"""
    try:
        blob, filename = targets_service.windows_setup_zip(request.args.get("central", ""), request.args.get("name", ""),
                                                           request.args.get("logpaths"))
    except ValidationError as e:
        return _bad_request(e)
    except OSError as e:
        return jsonify({"error": f"ไม่พบไฟล์ชุดติดตั้งใน image (rebuild): {e}"}), 500
    from flask import Response
    return Response(blob, mimetype="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"})


def _deploy_token_ok():
    """header X-Central-Token ต้องตรงกับ DEPLOY_CENTRAL_TOKEN (ไม่ตั้ง token = ปิดทั้งหมด)"""
    import hmac
    want = os.environ.get("DEPLOY_CENTRAL_TOKEN", "")
    got = request.headers.get("X-Central-Token", "")
    return bool(want) and hmac.compare_digest(want.encode(), got.encode())


@app.get("/api/internal/ssh-hosts")
def internal_ssh_hosts():
    """รายชื่อเครื่อง Linux (SSH) ให้ Deploy Manager ซิงก์เป็น Hosts (+ log path ที่ central ดึงอยู่ -> Log Folders)
    ใช้ token ของ Deploy Manager · ไม่ส่ง key / รหัสผ่านใด ๆ"""
    if not _deploy_token_ok():
        return jsonify({"error": "forbidden"}), 403
    out = []
    for t in targets_service.list_targets():
        if t.get("type") != "ssh" or not t.get("host"):
            continue
        ssh = t.get("ssh") or {}
        logs = [{"name": str(x.get("name") or ""), "path": str(x.get("path") or "")}
                for x in t.get("logs") or [] if isinstance(x, dict) and str(x.get("path") or "").startswith("/")]
        out.append({"name": t.get("name"), "host": t.get("host"), "port": int(ssh.get("port") or 22),
                    "user": ssh.get("user") or "", "group": t.get("group") or "", "logs": logs})
    return jsonify(out)


@app.post("/api/internal/deploy-event")
def internal_deploy_event():
    """Deploy Manager ส่งงานที่ทำเสร็จ (build / compose up-down / แก้ไฟล์ / ลบ image ...) มาเก็บใน Activity log
    failed -> แจ้ง Teams ตามที่ตั้งใน Settings > Notifications (หัวข้อ Deploy Manager)"""
    if not _deploy_token_ok():
        return jsonify({"error": "forbidden"}), 403
    d = request.get_json(silent=True) or {}
    s = lambda k, n=300: str(d.get(k) or "")[:n]
    ok = bool(d.get("ok"))
    details = {k: v for k, v in (("detail", s("detail", 500)), ("error", s("error", 1000)),
                                 ("cm_ticket", s("cm_ticket", 100))) if v}
    audit_service.append_audit({"user": s("user", 120), "role": "deploy-manager", "ip": _client_ip(),
                                "action": "deploy." + (s("action", 60) or "unknown"), "target": s("target", 120) or None,
                                "ok": ok, "status": None, "details": details})
    if not ok:
        notify_service.deploy_failed_async(s("user", 120), s("action", 60), s("target", 120), details)
    return jsonify({"ok": True})


@app.get("/api/links")
def ui_links():
    """ระบบอื่นที่เปิดจากหน้า Settings: Intellex Deploy Manager (profile deploy-manager ใน docker/.env)
    url ว่าง = หน้าเว็บใช้ http(s)://<host เดียวกับ central>:<port>"""
    profiles = {p.strip() for p in os.environ.get("COMPOSE_PROFILES", "").split(",")}
    try:
        port = int(os.environ.get("DEPLOY_MANAGER_PORT") or 8091)
    except ValueError:
        port = 8091
    allowed = bool(_access_of(session.get("username", ""))["deploy"])
    return jsonify({"deploy_manager": {"enabled": "deploy-manager" in profiles, "port": port,
                                        "url": os.environ.get("DEPLOY_MANAGER_URL", "").strip(),
                                        "allowed": allowed, "sso": "/deploy/sso"}})


# ============================================================
# Single sign-on ไป Deploy Manager: ผู้ใช้คนเดียวกัน (users.json) · สิทธิ์ = access.deploy
#   /deploy/sso -> ticket (HMAC ด้วย DEPLOY_CENTRAL_TOKEN · อายุ 60 วิ · ใช้ได้ครั้งเดียว) -> <Deploy Manager>/#sso=<ticket>
#   Deploy Manager ส่ง ticket กลับมาที่ /api/internal/sso-redeem (header X-Central-Token) -> ได้ข้อมูลผู้ใช้
#   หน้า login ของ Deploy Manager ตรวจ user / รหัสของ central ที่ /api/internal/auth
# ============================================================

SSO_TTL = 60
SSO_USED_FILE = os.path.join(STATE_DIR, "sso-used.json")


def _sso_sign(payload):
    import base64
    import hashlib
    import hmac
    raw = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
    sig = hmac.new(os.environ.get("DEPLOY_CENTRAL_TOKEN", "").encode(), raw.encode(), hashlib.sha256).hexdigest()
    return f"{raw}.{sig}"


def _sso_verify(ticket):
    """ถูกต้อง + ยังไม่หมดอายุ + ยังไม่เคยใช้ -> payload ไม่งั้น None"""
    import base64
    import fcntl
    import hashlib
    import hmac
    key = os.environ.get("DEPLOY_CENTRAL_TOKEN", "")
    if not key or "." not in (ticket or ""):
        return None
    raw, sig = ticket.rsplit(".", 1)
    want = hmac.new(key.encode(), raw.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(want, sig):
        return None
    try:
        payload = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))
    except ValueError:
        return None
    now = time.time()
    if not isinstance(payload, dict) or payload.get("exp", 0) < now:
        return None
    os.makedirs(STATE_DIR, exist_ok=True)
    with open(SSO_USED_FILE + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            with open(SSO_USED_FILE) as f:
                used = json.load(f)
        except (OSError, ValueError):
            used = {}
        used = {k: v for k, v in used.items() if v > now} if isinstance(used, dict) else {}
        if payload.get("n") in used:
            return None
        used[payload.get("n")] = payload["exp"]
        tmp = SSO_USED_FILE + ".tmp"
        with open(tmp, "w") as f:
            json.dump(used, f)
        os.replace(tmp, SSO_USED_FILE)
    return payload


def _deploy_base():
    url = os.environ.get("DEPLOY_MANAGER_URL", "").strip()
    if url:
        return url.rstrip("/") + "/"
    try:
        port = int(os.environ.get("DEPLOY_MANAGER_PORT") or 8091)
    except ValueError:
        port = 8091
    proto = (request.headers.get("X-Forwarded-Proto") or request.scheme or "http").split(",")[0].strip()
    host = (request.headers.get("X-Forwarded-Host") or request.host).split(",")[0].strip()
    hostname = host.rsplit(":", 1)[0] if not host.endswith("]") else host
    return f"{proto}://{hostname}:{port}/"


@app.get("/deploy/sso")
def deploy_sso():
    """เปิด Deploy Manager ด้วยบัญชีที่ล็อกอิน Central อยู่ (?host=<เครื่อง> เปิดที่เครื่องนั้น)"""
    import secrets
    name = session.get("username", "")
    prof = users_service.profile(name, AUTH_USERNAME)
    if not prof or not prof["access"]["deploy"]:
        audit("deploy.sso", None, ok=False, status=403, details={"reason": "ไม่มีสิทธิ์ Deploy Manager"})
        nxt = _first_page(name)
        return redirect(nxt if nxt != "/deploy/sso" else "/no-access")
    if not os.environ.get("DEPLOY_CENTRAL_TOKEN"):
        return jsonify({"error": "ยังไม่ได้ตั้ง DEPLOY_CENTRAL_TOKEN ใน docker/.env (รัน cm-update)"}), 503
    ticket = _sso_sign({"u": name, "n": secrets.token_urlsafe(12), "exp": int(time.time()) + SSO_TTL})
    host = (request.args.get("host") or "").strip()[:120]
    audit("deploy.sso", host or None, ok=True, status=302)
    frag = f"sso={ticket}" + (f"&host={quote(host)}" if host else "")
    return redirect(f"{_deploy_base()}#{frag}")


def _deploy_profile_json(prof):
    """+ machines: ชื่อเครื่องที่เห็นใน Deploy Manager (None = ทุกเครื่อง)"""
    sc = _machine_scope(prof["username"], prof["role"])
    return jsonify({"user": {**prof, "machines": sc[2] if sc else None}})


@app.post("/api/internal/sso-redeem")
def internal_sso_redeem():
    if not _deploy_token_ok():
        return jsonify({"error": "forbidden"}), 403
    payload = _sso_verify(str((request.get_json(silent=True) or {}).get("ticket") or ""))
    prof = users_service.profile(payload["u"], AUTH_USERNAME) if payload else None
    if not prof or not prof["access"]["deploy"]:
        return jsonify({"error": "invalid_ticket"}), 401
    audit("deploy.login", None, ok=True, status=200, user=prof["username"], role=prof["role"], details={"method": "sso"})
    return _deploy_profile_json(prof)


@app.post("/api/internal/auth")
def internal_auth():
    """หน้า login ของ Deploy Manager: ตรวจ user / รหัสผ่านของ central"""
    if not _deploy_token_ok():
        return jsonify({"error": "forbidden"}), 403
    d = request.get_json(silent=True) or {}
    name = str(d.get("username") or "").strip()
    ip = str(d.get("ip") or "")[:64]
    role = check_credentials(name, str(d.get("password") or ""))
    prof = users_service.profile(name, AUTH_USERNAME) if role else None
    if not prof:
        audit("deploy.login", None, ok=False, status=401, user=name[:64], role="", details={"method": "password", "client_ip": ip})
        return jsonify({"error": "invalid_credentials"}), 401
    if not prof["access"]["deploy"]:
        audit("deploy.login", None, ok=False, status=403, user=name, role=prof["role"], details={"reason": "ไม่มีสิทธิ์ Deploy Manager"})
        return jsonify({"error": "no_access"}), 403
    audit("deploy.login", None, ok=True, status=200, user=name, role=prof["role"], details={"method": "password", "client_ip": ip})
    return _deploy_profile_json(prof)


@app.get("/api/internal/user")
def internal_user():
    """ข้อมูล / สิทธิ์ล่าสุดของผู้ใช้ (Deploy Manager เรียกตอนเปิดหน้า -> ลด / ถอนสิทธิ์มีผลทันที)"""
    if not _deploy_token_ok():
        return jsonify({"error": "forbidden"}), 403
    prof = users_service.profile(str(request.args.get("username") or ""), AUTH_USERNAME)
    if not prof:
        return jsonify({"error": "not found"}), 404
    return _deploy_profile_json(prof)


@app.get("/api/agent-info")
def agent_info():
    """cm-agent: central พร้อมไหม (token / ใบรับรอง / ไฟล์ Fluent Bit + windows_exporter ใน data/agent-bin) + ค่าปริยาย
    gateway = central-agent-gw เปิดอยู่ไหม (profile agent-push · cm-update เปิดให้เองเมื่อมีเครื่องโหมด push)"""
    info = dict(targets_service.agent_info())
    profiles = {p.strip() for p in os.environ.get("COMPOSE_PROFILES", "").split(",")}
    info["gateway"] = "agent-push" in profiles or os.environ.get("CENTRAL_AGENT_GW", "").strip() == "1"
    return jsonify(info)


@app.get("/api/targets/<name>/agent-package.zip")
def targets_agent_package(name):
    """ชุดติดตั้ง cm-agent ของเครื่องนี้ (zip: .bat / .ps1 / config ที่กรอกให้แล้ว รวม token)"""
    try:
        blob, filename = targets_service.agent_package_zip(name, request.args.get("central", ""))
    except ValidationError as e:
        return _bad_request(e)
    except OSError as e:
        return jsonify({"error": f"ไม่พบไฟล์ชุดติดตั้งใน image (rebuild): {e}"}), 500
    from flask import Response
    return Response(blob, mimetype="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"})


@app.post("/api/targets/<name>/agent-install")
def targets_agent_install(name):
    """ติดตั้ง / อัปเดต cm-agent บนเครื่อง Windows จากหน้าเว็บ (บัญชี admin ใช้ครั้งเดียว ไม่เก็บ) ไม่สร้าง user ใหม่"""
    return _agent_job(name, targets_service.agent_install_request)


@app.post("/api/targets/<name>/agent-uninstall")
def targets_agent_uninstall(name):
    return _agent_job(name, lambda n, b: targets_service.agent_uninstall_request(n, b, user_name=_who()[0]))


def _agent_job(name, build):
    body = _json_body() or {}
    try:
        req = build(name, body)
    except ValidationError as e:
        return _bad_request(e)
    except OSError as e:
        return jsonify({"error": f"ไม่พบไฟล์ชุดติดตั้งใน image (rebuild): {e}"}), 500
    if req is None:
        return jsonify({"error": "not found"}), 404
    try:
        status, data = puller_post("/winrm-install", req, timeout=120)
    except (OSError, ValueError) as e:
        return jsonify({"error": f"ติดต่อ central-puller ไม่ได้: {e}"}), 502
    return jsonify(data), (202 if status in (200, 202) else 502)


@app.get("/api/targets/winrm-versions")
def targets_winrm_versions():
    """รุ่น module ที่ติดตั้งบนเครื่อง Windows แต่ละเครื่อง (จาก puller) เทียบกับรุ่นที่มากับ central นี้"""
    out = {"bundled": targets_service.bundled_module_version(), "targets": {}}
    try:
        status, data = puller_get("/winrm-status", {}, timeout=10)
        if status == 200:
            out["targets"] = {n: {"module": (st or {}).get("module") or "", "connected": bool((st or {}).get("connected")),
                                  "last_ok": (st or {}).get("last_ok")}
                              for n, st in (data.get("targets") or {}).items()}
    except Exception as e:  # noqa: BLE001
        out["error"] = f"ติดต่อ central-puller ไม่ได้: {e}"
    return jsonify(out)


@app.post("/api/targets/<name>/winrm-install")
def targets_winrm_install(name):
    """ติดตั้งบนเครื่อง Windows จากหน้าเว็บ: puller ทำในเบื้องหลัง (ใช้เวลา ~1-3 นาที) หน้าเว็บถามสถานะด้วย GET"""
    body = _json_body() or {}
    try:
        req = targets_service.winrm_install_request(name, body)
    except ValidationError as e:
        return _bad_request(e)
    except OSError as e:
        return jsonify({"error": f"ไม่พบไฟล์ชุดติดตั้งใน image (rebuild): {e}"}), 500
    if req is None:
        return jsonify({"error": "not found"}), 404
    try:
        status, data = puller_post("/winrm-install", req, timeout=30)
    except (OSError, ValueError) as e:
        return jsonify({"error": f"ติดต่อ central-puller ไม่ได้: {e}"}), 502
    return jsonify(data), (202 if status in (200, 202) else 502)


@app.post("/api/targets/<name>/winrm-uninstall")
def targets_winrm_uninstall(name):
    """ถอนการติดตั้งจากเครื่อง Windows (ทุกอย่างที่ setup สร้าง รวม user cm-monitor และ profile) ทำเบื้องหลังเหมือนติดตั้ง"""
    body = _json_body() or {}
    try:
        req = targets_service.winrm_uninstall_request(name, body, user_name=_who()[0])
    except ValidationError as e:
        return _bad_request(e)
    except OSError as e:
        return jsonify({"error": f"ไม่พบไฟล์ตัวถอนใน image (rebuild): {e}"}), 500
    if req is None:
        return jsonify({"error": "not found"}), 404
    try:
        status, data = puller_post("/winrm-install", req, timeout=30)
    except (OSError, ValueError) as e:
        return jsonify({"error": f"ติดต่อ central-puller ไม่ได้: {e}"}), 502
    return jsonify(data), (202 if status in (200, 202) else 502)


@app.get("/api/targets/<name>/winrm-install")
def targets_winrm_install_status(name):
    try:
        status, data = puller_get("/winrm-install-status", {"name": name}, timeout=15)
    except (OSError, ValueError) as e:
        return jsonify({"state": "unknown", "error": f"ติดต่อ central-puller ไม่ได้: {e}"}), 502
    try:
        data = targets_service.winrm_install_apply(name, data)
    except (OSError, YAMLError, targets_service.cm_secrets.SecretError) as e:
        data = {**data, "error": f"ติดตั้งสำเร็จแต่บันทึกค่าไม่ได้: {e}"}
    return jsonify(data), status


@app.post("/api/targets/<name>/sensor-toggle")
def targets_sensor_toggle(name):
    """ปิด / เปิด sensor เดียว (เช่น ping ไปไม่ถึงเครื่อง)  body: {"sensor": "net_latency", "disabled": true}
    sensor = ส่วนหลัง "<เครื่อง>:" ของ sensor id · ปิดแล้ว puller แสดงเป็น Paused ไม่แจ้งเตือน (operator ขึ้นไป)"""
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        out = targets_service.set_sensor_disabled(name, body.get("sensor"), bool(body.get("disabled")))
    except ValidationError as e:
        return _bad_request(e)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    return (jsonify(out), 200) if out else (jsonify({"error": "not found"}), 404)


@app.post("/api/targets/<name>/sensor-settings")
def targets_sensor_settings(name):
    """Priority (1-5) / นานกี่นาทีก่อนแจ้ง ของ sensor เดียว  body: {"sensor": "cpu", "priority": 5, "minutes": 10}
    ว่าง = ใช้ค่าของเครื่อง · ยังไม่ครบเวลา = บันทึก System log แต่ไม่แจ้ง · priority สูง = แจ้งก่อน (operator ขึ้นไป)"""
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        out = targets_service.set_sensor_settings(name, body.get("sensor"), body.get("priority"), body.get("minutes"),
                                                  body.get("warning"), body.get("error"), body.get("notify"), body.get("low"))
    except ValidationError as e:
        return _bad_request(e)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    return (jsonify(out), 200) if out else (jsonify({"error": "not found"}), 404)


@app.put("/api/targets/<name>/pause")
def targets_pause(name):
    """Pause / Resume เครื่อง  body: {"paused": true|false, "reason": "..."}  Pause ต้องมีเหตุผล"""
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        result = targets_service.set_paused(name, bool(body.get("paused")), body.get("reason"), session.get("username"))
    except ValidationError as e:
        return _bad_request(e)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    if result is None:
        return jsonify({"error": "not found"}), 404
    return jsonify(result)


@app.get("/api/targets/<name>/log-status")
def targets_log_status(name):
    """log ที่ตั้งไว้ของเครื่อง: ดึงล่าสุดเมื่อไหร่ / กี่ไฟล์ (checkpoints)
    ?check=1 -> ให้ puller SSH ไปตรวจสด (โฟลเดอร์มีไหม / มีไฟล์ตรง path ไหม / อ่านได้ไหม)"""
    try:
        result = targets_service.log_status(name)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    if result is None:
        return jsonify({"error": "not found"}), 404
    if request.args.get("check") == "1":
        try:
            status, data = puller_get("/log-check", {"target": name}, timeout=40)
        except Exception as e:
            status, data = 502, {"error": f"ติดต่อ puller ไม่ได้: {e}"}
        if status == 200:
            live = {(r.get("name"), r.get("path")): r for r in data.get("logs") or []}
            for row in result["logs"]:
                row["check"] = live.get((row["name"], row["path"]))
        else:
            result["check_error"] = data.get("error") or f"HTTP {status}"
    return jsonify(result)


@app.get("/api/targets/<name>/browse")
def targets_browse(name):
    """Settings > Log > เลือกไฟล์: โฟลเดอร์ / ไฟล์บนเครื่อง (Linux ผ่าน SSH · Windows ผ่าน WinRM module 1.1.7+) ไม่เปิดไฟล์
    ?path= ว่าง = /var/log (Linux) / รายการไดรฟ์ (Windows)"""
    try:
        status, data = puller_get("/browse", {"target": name, "path": request.args.get("path", "")}, timeout=40)
    except Exception as e:
        return jsonify({"error": f"ติดต่อ puller ไม่ได้: {e}"}), 502
    if status == 404:
        return jsonify({"error": "ยังไม่ได้บันทึกเครื่องนี้ - กด Save ก่อน"}), 404
    return jsonify(data), status


# ============================================================
# Web / SSL checks
# ============================================================

@app.get("/api/checks")
def checks_list():
    try:
        return jsonify({"checks": checks_service.get_checks()})
    except (OSError, YAMLError) as e:
        return _config_error(e)


@app.post("/api/checks")
def checks_add():
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        return jsonify(checks_service.add_check(body)), 201
    except ValidationError as e:
        return _bad_request(e)
    except (OSError, YAMLError) as e:
        return _config_error(e)


@app.put("/api/checks/<name>")
def checks_update(name):
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        result = checks_service.update_check(name, body)
    except ValidationError as e:
        return _bad_request(e)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    if result is None:
        return jsonify({"error": "not found"}), 404
    return jsonify(result)


@app.put("/api/checks/<name>/pause")
def checks_pause(name):
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        result = checks_service.set_check_paused(name, bool(body.get("paused")))
    except (OSError, YAMLError) as e:
        return _config_error(e)
    if result is None:
        return jsonify({"error": "not found"}), 404
    return jsonify(result)


@app.delete("/api/checks/<name>")
def checks_delete(name):
    try:
        deleted = checks_service.delete_check(name)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    if not deleted:
        return jsonify({"error": "not found"}), 404
    return jsonify({"status": "ok"})


@app.get("/api/targets/<name>/services")
def targets_watch_services_get(name):
    """service ที่เลือกให้แสดงในการ์ด Service ของเครื่องนี้ ([] = แสดงทั้งหมด)"""
    try:
        services = targets_service.get_watch_services(name)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    if services is None:
        return jsonify({"error": "not found"}), 404
    return jsonify({"web": name, "services": services})


@app.put("/api/targets/<name>/services")
def targets_watch_services_put(name):
    """บันทึก service ที่จะแสดง  body: {"services": ["nginx.service", ...]}  ([] = แสดงทั้งหมด)"""
    body = _json_body()
    if body is None:
        return jsonify({"error": "json_required"}), 415
    try:
        services = targets_service.set_watch_services(name, body.get("services"))
    except ValidationError as e:
        return _bad_request(e)
    except (OSError, YAMLError) as e:
        return _config_error(e)
    if services is None:
        return jsonify({"error": "not found"}), 404
    return jsonify({"web": name, "services": services})


# ============================================================
# รันตรง (ใช้ตอนพัฒนา; production ใช้ gunicorn)
# ============================================================

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000)
