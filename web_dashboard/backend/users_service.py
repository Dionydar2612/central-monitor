"""
users_service.py - ผู้ใช้หลายคน + สิทธิ์ (role) ของหน้าเว็บ
===========================================================

role (เรียงจากสิทธิ์น้อย -> มาก)
    viewer    ดูได้อย่างเดียว
    operator  + Pause/Resume เครื่องและ check, กด Load INFO log, เลือก service ที่จะแสดง, Acknowledge
              + Settings: Custom alert rules (สร้าง/แก้/ลบได้ทุกกฎ, owner = คนสร้าง)
              + Settings > เครื่อง: แก้แท็บ การแจ้งเตือน + Log (targets_service.update_monitoring)
    admin     + หน้า Settings ทั้งหมด (เพิ่ม/ลบเครื่อง, การเชื่อมต่อ, ผู้ใช้, Notifications, Retention) (เพิ่ม/แก้/ลบเครื่อง, web check, จัดการผู้ใช้)

เก็บที่ไหน
    data/state/users.json  (ไม่อยู่ใน git, อยู่ใต้ data/ ที่ถูกสำรองตอน cm-update)
    รหัสผ่านเก็บเป็น PBKDF2-SHA256 (200,000 รอบ + salt สุ่ม) ไม่เก็บรหัสจริง

บัญชีจาก docker/.env (CENTRAL_AUTH_USERNAME / CENTRAL_AUTH_PASSWORD)
    ยังใช้ได้เสมอและเป็น admin  -> กันล็อกตัวเองออกจากระบบ (ลืมรหัสผู้ใช้อื่นก็ยังเข้าได้)
    สร้างผู้ใช้ชื่อเดียวกับบัญชีนี้ใน users.json ไม่ได้

สิทธิ์รายหน้า (access) - admin เลือกให้แต่ละคนเข้าหน้าไหนได้ (role admin = ทุกหน้าเสมอ)
    access.central   หน้า Central Monitor (CENTRAL_PAGES)  ไม่ตั้ง = ทุกหน้า ยกเว้น User Analytics
    access.deploy    หน้า Deploy Manager (DEPLOY_PAGES)    ไม่ตั้ง = เข้า Deploy Manager ไม่ได้
    ผู้ใช้คนเดียวกันทั้ง 2 ระบบ: Deploy Manager ตรวจรหัส / SSO ผ่าน central (api.py /api/internal/*) แล้วใช้ access.deploy
    email / display_name / ms365 (เปิด login ด้วย Microsoft 365 + อีเมลที่ผูก) เก็บไว้ในผู้ใช้คนเดียวกัน
เครื่องที่เห็น (scope) - ผู้ใช้ที่ไม่ใช่ admin เห็นเฉพาะเครื่องในกลุ่ม / รายเครื่องที่เลือก ทั้ง Central และ Deploy Manager
    scope.groups    กลุ่ม (รวมกลุ่มย่อย + เครื่องที่ย้ายเข้ากลุ่มทีหลัง)   scope.machines  ชื่อเครื่อง
    ว่างทั้งคู่ = เห็นทุกเครื่อง · ตรวจ / กรองที่ api.py (_machine_scope)

ใช้โดย: auth.py (ตรวจรหัส), api.py (/api/users*, ตรวจสิทธิ์ทุก request, SSO ของ Deploy Manager)
"""

import base64
import contextlib
import fcntl
import hashlib
import hmac
import json
import os
import re
import secrets
import time

from settings import STATE_DIR

USERS_FILE = os.path.join(STATE_DIR, "users.json")
LOCK_FILE = os.path.join(STATE_DIR, ".users.lock")

ROLES = ("viewer", "operator", "admin")
ROLE_LEVEL = {r: i for i, r in enumerate(ROLES)}

USERNAME_RE = re.compile(r"^[A-Za-z0-9_.@-]{2,40}$")
EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$")

# หน้า Central Monitor: (key, ชื่อ, path ของหน้าเว็บ)
CENTRAL_PAGES = (
    ("dashboard", "Dashboard", "/"),
    ("events", "Events / Sensors", "/events"),
    ("sensor", "Sensor", "/sensor"),
    ("apps", "Apps & Web", "/apps"),
    ("network", "Network & Security", "/network"),
    ("ntp", "NTP", "/ntp"),
    ("analytics", "User Analytics", "/analytics"),
    ("settings", "Settings", "/settings"),
)
# หน้า Deploy Manager: (key, ชื่อ, หน้าสำหรับ admin เดิม)
DEPLOY_PAGES = (
    ("build", "Build Image", False),
    ("terminal", "Terminal View", False),
    ("containers", "Container Status", False),
    ("services", "Services", False),
    ("scripts", "Scripts", False),
    ("images", "Docker Images", False),
    ("error-logs", "Error Logs", False),
    ("hosts", "Hosts", False),
    ("ssh-key", "My SSH Keys", False),
    ("config-files", "Config Files", True),
    ("log-folders", "Log Folders", True),
    ("audit-log", "Audit Log", True),
    ("system-backup", "System Backup", True),
)
CENTRAL_KEYS = tuple(k for k, _, _ in CENTRAL_PAGES)
DEPLOY_KEYS = tuple(k for k, _, _ in DEPLOY_PAGES)
DEFAULT_CENTRAL = tuple(k for k in CENTRAL_KEYS if k != "analytics")
PAGE_BY_PATH = {path: k for k, _, path in CENTRAL_PAGES}
PAGE_BY_PATH.update({"/index.html": "dashboard", "/events.html": "events", "/sensor.html": "sensor", "/apps.html": "apps",
                     "/network.html": "network", "/ntp.html": "ntp", "/analytics.html": "analytics", "/settings.html": "settings"})
MIN_PASSWORD = 8
ITERATIONS = 200_000


class UserError(Exception):
    def __init__(self, fields, status=400):
        super().__init__("user")
        self.fields = fields
        self.status = status


def role_at_least(role, needed):
    return ROLE_LEVEL.get(role or "", -1) >= ROLE_LEVEL[needed]


# ------------------------------------------------------------------
# รหัสผ่าน
# ------------------------------------------------------------------

def hash_password(password):
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, ITERATIONS)
    return "pbkdf2_sha256${}${}${}".format(
        ITERATIONS, base64.b64encode(salt).decode(), base64.b64encode(digest).decode()
    )


def verify_password(password, stored):
    try:
        algo, rounds, salt, digest = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        test = hashlib.pbkdf2_hmac(
            "sha256", str(password).encode("utf-8"), base64.b64decode(salt), int(rounds)
        )
        return hmac.compare_digest(test, base64.b64decode(digest))
    except (ValueError, TypeError):
        return False


# ------------------------------------------------------------------
# อ่าน/เขียนไฟล์
# ------------------------------------------------------------------

@contextlib.contextmanager
def _locked():
    os.makedirs(STATE_DIR, exist_ok=True)
    with open(LOCK_FILE, "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


def _load():
    try:
        with open(USERS_FILE) as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _save(users):
    tmp = USERS_FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(users, f, indent=2)
    os.chmod(tmp, 0o600)
    os.replace(tmp, USERS_FILE)


def effective_access(role, u):
    """หน้าที่เข้าได้จริง {central: [...], deploy: [...]} (admin = ทุกหน้า)"""
    if role == "admin":
        return {"central": list(CENTRAL_KEYS), "deploy": list(DEPLOY_KEYS)}
    acc = (u or {}).get("access") or {}
    c = acc.get("central")
    d = acc.get("deploy")
    return {"central": [k for k in CENTRAL_KEYS if k in (c if isinstance(c, list) else DEFAULT_CENTRAL)],
            "deploy": [k for k in DEPLOY_KEYS if isinstance(d, list) and k in d]}


SCOPE_ITEM_RE = re.compile(r"^[^\x00-\x1f]{1,200}$")


def scope_of(role, u):
    """เครื่องที่เห็น {groups, machines} (admin / ไม่ได้ตั้ง = ว่าง = ทุกเครื่อง)"""
    if role == "admin":
        return {"groups": [], "machines": []}
    sc = (u or {}).get("scope") or {}
    return {"groups": [str(x) for x in sc.get("groups") or []], "machines": [str(x) for x in sc.get("machines") or []]}


def _public(name, u):
    ms = u.get("ms365") or {}
    return {"username": name, "role": u.get("role"), "created_at": u.get("created_at"),
            "updated_at": u.get("updated_at"), "last_login": u.get("last_login"),
            "email": u.get("email") or "", "display_name": u.get("display_name") or "",
            "access": effective_access(u.get("role"), u),
            "scope": scope_of(u.get("role"), u),
            "ms365": {"enabled": bool(ms.get("enabled")), "email": ms.get("email") or ""}}


def _clean_profile(data, errors, current=None):
    """ช่องเพิ่มเติม: email / display_name / access / ms365 -> dict ที่จะเก็บ (เฉพาะช่องที่ส่งมา)"""
    out = {}
    if "email" in data:
        email = str(data.get("email") or "").strip()
        if email and not EMAIL_RE.match(email):
            errors["email"] = "อีเมลไม่ถูกต้อง"
        out["email"] = email
    if "display_name" in data:
        out["display_name"] = str(data.get("display_name") or "").strip()[:80]
    if "access" in data:
        acc = data.get("access") or {}
        if not isinstance(acc, dict):
            errors["access"] = "access ไม่ถูกต้อง"
        else:
            cur = dict((current or {}).get("access") or {})
            for part, keys in (("central", CENTRAL_KEYS), ("deploy", DEPLOY_KEYS)):
                if part in acc:
                    v = acc.get(part)
                    if not isinstance(v, list) or any(x not in keys for x in v):
                        errors["access"] = f"หน้าที่เลือกใน {part} ไม่ถูกต้อง"
                    else:
                        cur[part] = [k for k in keys if k in v]
            out["access"] = cur
    if "scope" in data:
        sc = data.get("scope") or {}
        if not isinstance(sc, dict):
            errors["scope"] = "scope ไม่ถูกต้อง"
        else:
            out_sc = {}
            for k in ("groups", "machines"):
                v = sc.get(k) or []
                if not isinstance(v, list) or len(v) > 2000 or not all(isinstance(x, str) and SCOPE_ITEM_RE.match(x.strip()) for x in v):
                    errors["scope"] = f"รายการ {k} ไม่ถูกต้อง"
                    break
                out_sc[k] = sorted({x.strip().strip("/") for x in v if x.strip().strip("/")})
            else:
                out["scope"] = out_sc
    if "ms365" in data:
        ms = data.get("ms365") or {}
        email = str(ms.get("email") or "").strip()
        if email and not EMAIL_RE.match(email):
            errors["ms365"] = "อีเมล Microsoft 365 ไม่ถูกต้อง"
        out["ms365"] = {"enabled": bool(ms.get("enabled")), "email": email}
    return out


def profile(name, builtin_admin=None):
    """ข้อมูลผู้ใช้ที่ใช้ร่วมกับ Deploy Manager (SSO / login) · ไม่มีผู้ใช้ -> None · ไม่มีรหัสผ่าน"""
    if builtin_admin and name == builtin_admin:
        return {"username": name, "role": "admin", "email": "", "display_name": name,
                "access": effective_access("admin", None), "scope": scope_of("admin", None), "ms365": {"enabled": False, "email": ""}}
    u = _load().get(str(name))
    if not u or u.get("role") not in ROLES:
        return None
    p = _public(name, u)
    return {k: p[k] for k in ("username", "role", "email", "display_name", "access", "scope", "ms365")}


def can_access(name, role, part, key, builtin_admin=None):
    if role == "admin" or (builtin_admin and name == builtin_admin):
        return True
    return key in effective_access(role, _load().get(str(name)))[part]


# ------------------------------------------------------------------
# ใช้จาก auth / api
# ------------------------------------------------------------------

def authenticate(username, password):
    """ถูก -> role, ผิด/ไม่มีผู้ใช้ -> None  (ไม่รวมบัญชีจาก .env ซึ่ง auth.py ตรวจเอง)"""
    u = _load().get(str(username))
    if not u or not verify_password(password, u.get("password", "")):
        return None
    with contextlib.suppress(OSError), _locked():
        users = _load()
        if username in users:
            users[username]["last_login"] = int(time.time())
            _save(users)
    return u.get("role") if u.get("role") in ROLES else None


def current_role(username):
    """role ปัจจุบันของผู้ใช้ใน users.json (ถูกลบ -> None)  ใช้ตรวจทุก request: ลด/ลบสิทธิ์แล้วมีผลทันที"""
    u = _load().get(str(username))
    return u.get("role") if u else None


def list_users():
    return [_public(n, u) for n, u in sorted(_load().items(), key=lambda kv: kv[0].lower())]


def _check_password(password, errors):
    if not isinstance(password, str) or len(password) < MIN_PASSWORD:
        errors["password"] = f"รหัสผ่านอย่างน้อย {MIN_PASSWORD} ตัวอักษร"


def add_user(data, reserved_name):
    errors = {}
    name = str(data.get("username", "")).strip()
    role = data.get("role")
    if not USERNAME_RE.match(name):
        errors["username"] = "ใช้ A-Z a-z 0-9 _ . @ - ยาว 2-40 ตัว"
    elif name == reserved_name:
        errors["username"] = "ชื่อนี้เป็นบัญชี admin จาก docker/.env อยู่แล้ว"
    if role not in ROLES:
        errors["role"] = "role ต้องเป็น viewer / operator / admin"
    _check_password(data.get("password"), errors)
    extra = _clean_profile(data, errors)
    if errors:
        raise UserError(errors)
    with _locked():
        users = _load()
        if name in users:
            raise UserError({"username": "มีผู้ใช้นี้แล้ว"})
        now = int(time.time())
        users[name] = {"role": role, "password": hash_password(data["password"]),
                       "created_at": now, "updated_at": now, **extra}
        _save(users)
        return _public(name, users[name])


def update_user(name, data):
    """แก้ role / รหัสผ่าน / email / display_name / access / ms365 (ส่งเฉพาะช่องที่ต้องการแก้)  ไม่มีผู้ใช้ -> None"""
    errors = {}
    if "role" in data and data["role"] not in ROLES:
        errors["role"] = "role ต้องเป็น viewer / operator / admin"
    if data.get("password"):
        _check_password(data["password"], errors)
    with _locked():
        users = _load()
        if name not in users:
            return None
        extra = _clean_profile(data, errors, users[name])
        if errors:
            raise UserError(errors)
        users[name].update(extra)
        if "role" in data:
            users[name]["role"] = data["role"]
        if data.get("password"):
            users[name]["password"] = hash_password(data["password"])
        users[name]["updated_at"] = int(time.time())
        _save(users)
        return _public(name, users[name])


def delete_user(name):
    with _locked():
        users = _load()
        if name not in users:
            return False
        del users[name]
        _save(users)
        return True


# ------------------------------------------------------------------
# Microsoft 365 / Entra ID (ย้ายมาจาก Deploy Manager) - เก็บค่าไว้ล่วงหน้า ยังไม่มีขั้นตอน login ด้วย MS365
#   data/state/ms365.json (mode 600) · client secret ไม่ส่งกลับไปหน้าเว็บ (ส่งว่าง = คงค่าเดิม)
# ------------------------------------------------------------------

MS365_FILE = os.path.join(STATE_DIR, "ms365.json")
GUID_RE = re.compile(r"^[0-9a-fA-F-]{36}$")


def get_ms365():
    try:
        with open(MS365_FILE) as f:
            d = json.load(f)
    except (OSError, ValueError):
        d = {}
    d = d if isinstance(d, dict) else {}
    return {"enabled": bool(d.get("enabled")), "tenant_id": d.get("tenant_id") or "", "client_id": d.get("client_id") or "",
            "redirect_uri": d.get("redirect_uri") or "", "has_secret": bool(d.get("client_secret")),
            "updated_at": d.get("updated_at")}


def update_ms365(data):
    errors = {}
    tenant = str(data.get("tenant_id") or "").strip()
    client = str(data.get("client_id") or "").strip()
    redirect = str(data.get("redirect_uri") or "").strip()
    if tenant and not (GUID_RE.match(tenant) or re.match(r"^[A-Za-z0-9.-]{3,100}$", tenant)):
        errors["tenant_id"] = "Tenant ID เป็น GUID หรือโดเมน เช่น contoso.onmicrosoft.com"
    if client and not GUID_RE.match(client):
        errors["client_id"] = "Client ID เป็น GUID"
    if redirect and not re.match(r"^https?://\S+$", redirect):
        errors["redirect_uri"] = "Redirect URI ต้องขึ้นต้นด้วย http:// หรือ https://"
    if data.get("enabled") and not (tenant and client):
        errors["enabled"] = "เปิดใช้ต้องกรอก Tenant ID และ Client ID"
    if errors:
        raise UserError(errors)
    with _locked():
        try:
            with open(MS365_FILE) as f:
                old = json.load(f)
        except (OSError, ValueError):
            old = {}
        secret = str(data.get("client_secret") or "").strip() or (old.get("client_secret") if isinstance(old, dict) else "") or ""
        if data.get("clear_secret"):
            secret = ""
        d = {"enabled": bool(data.get("enabled")), "tenant_id": tenant, "client_id": client, "client_secret": secret,
             "redirect_uri": redirect, "updated_at": int(time.time())}
        tmp = MS365_FILE + ".tmp"
        with open(tmp, "w") as f:
            json.dump(d, f, indent=2)
        os.chmod(tmp, 0o600)
        os.replace(tmp, MS365_FILE)
    return get_ms365()
