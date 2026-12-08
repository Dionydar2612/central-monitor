"""
search_analytics.py - User Analytics: อ่าน Nginx access log -> สถิติการค้นหา (thread แยกใน central-puller)
=========================================================================================================

ภาพรวม (รายละเอียด: docs/USER-ANALYTICS-TH.md)
    log บนเครื่อง central (เช่น /home/saknarin/log/intellex_access.log)
      -> อ่านต่อจาก checkpoint (inode + byte offset)          read_increment()
      -> คัดเฉพาะ endpoint ค้นหา + แยกส่วนบรรทัด              parse_line() / to_event()
      -> SearchEvent (raw) ใน data/state/search_analytics.db   insert_events()  (กันซ้ำด้วย sha1 ของบรรทัด)
      -> สรุปรายวัน (คำนวณใหม่จาก raw ทั้งวัน + ตรวจยอด)       aggregate_day()
      -> สรุปรายเดือน (จากตารางรายวัน ไม่ต้องมี raw)          aggregate_month()
      -> ลบ raw เก่ากว่า retention เฉพาะวันที่ตรวจแล้ว         delete_old_raw()
    หน้าเว็บ (central-api / analytics_service.py) อ่าน DB เดียวกันแบบอ่านอย่างเดียว

แหล่ง log 2 แบบ
    1) ไฟล์บนเครื่องเป้าหมาย (เหมือน log ทั่วไป): Settings > Edit เครื่อง > แท็บ Log > ติ๊ก "สถิติการค้นหา"
       -> puller.yaml targets[].logs[].analytics: true · อ่านผ่าน SSH ต่อจาก offset (read_remote_increment)
       log นี้ไม่ส่งเข้า OpenSearch / หน้า Logs (log_puller ข้าม) เพื่อไม่ดึงไฟล์เดียวกันซ้ำ 2 ทาง
    2) ไฟล์บนเครื่อง central: หน้า User Analytics > ตั้งค่า (search_analytics.sources)

ตั้งค่า (หน้า User Analytics > ตั้งค่า หรือ puller.yaml)
    search_analytics:
      enabled: true
      interval_minutes: 60          # ซิงก์ทุกกี่นาที (5-1440)
      retention_days: 30            # เก็บ raw กี่วัน (1-365) · สถิติเก็บถาวร
      timezone: Asia/Bangkok
      sources:                      # ไฟล์ log บนเครื่อง central (path จริงบนเครื่อง ต้องอยู่ใต้ CENTRAL_LOG_ROOT)
        - {name: intellex, path: /home/saknarin/log/intellex_access.log}
      endpoints: [...]              # (ไม่ใส่ = DEFAULT_RULES) {path, category, kind: search|suggest, param}

ไฟล์บนเครื่องมองเห็นใน container ผ่าน mount  CENTRAL_LOG_ROOT (เครื่อง) -> /hostfs (อ่านอย่างเดียว)
กดซิงก์จากหน้าเว็บ = central-api เขียน data/state/search_analytics.request -> thread นี้เห็นภายใน ~10 วินาที
"""

import hashlib
import json
import os
import re
import sqlite3
import threading
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, unquote

from config import STATE_DIR, load_config

DB_FILE = os.environ.get("CENTRAL_ANALYTICS_DB", os.path.join(STATE_DIR, "search_analytics.db"))
REQUEST_FILE = os.path.join(STATE_DIR, "search_analytics.request")
HOST_ROOT = os.environ.get("CENTRAL_LOG_ROOT_HOST", "/home").rstrip("/") or "/"
MOUNT_ROOT = os.environ.get("CENTRAL_LOG_ROOT_MOUNT", "/hostfs").rstrip("/") or "/"
BATCH_LINES = 20000
TICK = 10

DEFAULTS = {"enabled": True, "interval_minutes": 60, "retention_days": 30, "timezone": "Asia/Bangkok"}

# endpoint ค้นหาของแอป Intellex (จาก log จริง) · search = กดค้นหา · suggest = autocomplete ระหว่างพิมพ์
DEFAULT_RULES = [
    {"path": "/api/company/search-juristicpersoninfo", "category": "company", "kind": "search", "param": "q"},
    {"path": "/api/people/search-personinfo", "category": "person", "kind": "search", "param": "q"},
    {"path": "/api/procurement/search", "category": "procurement", "kind": "search", "param": "q"},
    {"path": "/api/news/search", "category": "news", "kind": "search", "param": "q"},
    {"path": "/api/sales-leads/search", "category": "sales_leads", "kind": "search", "param": "q"},
    {"path": "/api/company/search-suggest", "category": "company_suggest", "kind": "suggest", "param": "q"},
    {"path": "/api/people/search-suggest", "category": "person_suggest", "kind": "suggest", "param": "name"},
]

# ---------------------------------------------------------------------
# ตั้งค่า
# ---------------------------------------------------------------------


def settings(config=None):
    sa = (config if config is not None else load_config()).get("search_analytics") or {}
    sa = sa if isinstance(sa, dict) else {}
    out = {k: sa.get(k, v) for k, v in DEFAULTS.items()}
    out["enabled"] = sa.get("enabled", True) is not False
    out["interval_minutes"] = min(1440, max(5, int(out["interval_minutes"] or 60)))
    out["retention_days"] = min(365, max(1, int(out["retention_days"] or 30)))
    out["sources"] = [s for s in sa.get("sources") or [] if isinstance(s, dict) and s.get("path")]
    rules = sa.get("endpoints")
    out["endpoints"] = [
        {"path": str(r["path"]), "category": str(r.get("category") or "other"),
         "kind": "suggest" if r.get("kind") == "suggest" else "search", "param": str(r.get("param") or "q")}
        for r in rules if isinstance(r, dict) and r.get("path")
    ] if isinstance(rules, list) and rules else list(DEFAULT_RULES)
    return out


def host_to_container(path):
    """path บนเครื่อง (/home/a/log/x.log) -> path ใน container (/hostfs/a/log/x.log) · นอก CENTRAL_LOG_ROOT -> None"""
    p = os.path.normpath(str(path or ""))
    if not p.startswith("/") or ".." in p.split("/"):
        return None
    root = HOST_ROOT
    if root != "/" and p != root and not p.startswith(root + "/"):
        return None
    rel = p[len(root):] if root != "/" else p
    return MOUNT_ROOT + rel if rel else MOUNT_ROOT


# ---------------------------------------------------------------------
# แยกบรรทัด log (nginx combined) -> เหตุการณ์ค้นหา
# ---------------------------------------------------------------------

MONTHS = {m: i for i, m in enumerate(("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"), 1)}
LINE = re.compile(
    r'^(\S+) \S+ (\S+) \[(\d{2})/(\w{3})/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-]\d{4})\] '
    r'"(\S+) (\S+)(?: [^"]*)?" (\d{3}) (\d+|-)(?: "((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)")?(.*)$'
)


def parse_line(line):
    """1 บรรทัด -> dict (ไม่ใช่รูปแบบ combined -> None)"""
    m = LINE.match(line)
    if not m or m.group(4) not in MONTHS:
        return None
    tz = m.group(9)
    off = (1 if tz[0] == "+" else -1) * (int(tz[1:3]) * 60 + int(tz[3:5]))
    try:
        t = datetime(int(m.group(5)), MONTHS[m.group(4)], int(m.group(3)), int(m.group(6)), int(m.group(7)),
                     int(m.group(8)), tzinfo=timezone(timedelta(minutes=off))).astimezone(timezone.utc)
    except ValueError:
        return None
    uri = m.group(11)
    path, _, query = uri.partition("?")
    extra = {}
    for kv in (m.group(16) or "").split():
        k, eq, v = kv.partition("=")
        if eq and k:
            extra[k] = v.strip('"')
    return {"ip": m.group(1), "time": t, "method": m.group(10), "path": path,
            "params": parse_qs(query, keep_blank_values=True), "status": int(m.group(12)),
            "size": None if m.group(13) == "-" else int(m.group(13)),
            "ua": m.group(15) if m.group(15) and m.group(15) != "-" else None, "extra": extra}


def normalize_keyword(raw):
    """รวมคำที่ต่างกันแค่ช่องว่าง / ตัวพิมพ์ใหญ่-เล็ก · ไม่ตัดคำ / ไม่เปลี่ยนความหมาย"""
    if raw is None:
        return None
    import unicodedata
    s = re.sub(r"\s+", " ", re.sub("[​-‍﻿]", "", unicodedata.normalize("NFKC", raw))).strip()
    return s.lower()[:300] if s else None


def display_keyword(raw):
    if raw is None:
        return None
    import unicodedata
    s = re.sub(r"\s+", " ", unicodedata.normalize("NFKC", raw)).strip()
    return s[:300] if s else None


def classify_status(status, result_count=None):
    """HTTP 200 ไม่ได้แปลว่าเจอผล: log ไม่มีจำนวนผล -> 2xx/304 = SUCCESS (ตอบสำเร็จ) · results=0 -> NO_RESULT"""
    if status >= 500:
        return "ERROR"
    if status in (401, 403, 429):
        return "DENIED"
    if status >= 400:
        return "ERROR"
    if 200 <= status < 300 or status == 304:
        return "NO_RESULT" if result_count == 0 else "SUCCESS"
    return "UNKNOWN"


def ua_info(ua):
    if not ua:
        return None, None
    browser = ("Edge" if "Edg/" in ua else "Opera" if "OPR/" in ua else "Firefox" if "Firefox/" in ua
               else "Chrome" if "Chrome/" in ua else "Safari" if "Safari/" in ua
               else "Bot" if re.search(r"bot|crawl|spider", ua, re.I) else "Other")
    os_ = ("Windows" if "Windows" in ua else "iOS" if re.search(r"iPhone|iPad|iOS", ua) else "Android" if "Android" in ua
           else "macOS" if re.search(r"Mac OS X|Macintosh", ua) else "Linux" if "Linux" in ua else "Other")
    return browser, os_


_TZ = {}


def local_day(dt, tz="Asia/Bangkok"):
    """เวลา UTC -> วันที่ตามเขตเวลา 'YYYY-MM-DD' (ไม่มี tzdata -> +07:00)"""
    z = _TZ.get(tz)
    if z is None:
        try:
            from zoneinfo import ZoneInfo
            z = ZoneInfo(tz)
        except Exception:  # noqa: BLE001
            z = timezone(timedelta(hours=7))
        _TZ[tz] = z
    return dt.astimezone(z).strftime("%Y-%m-%d")


def to_event(rec, rules, source, line_hash, tz="Asia/Bangkok"):
    """บรรทัดที่แยกแล้ว -> เหตุการณ์ค้นหา (ไม่ใช่ endpoint ค้นหา -> None)"""
    if rec is None or rec["method"] not in ("GET", "POST"):
        return None
    rule = next((r for r in rules if r["path"] == rec["path"]), None)
    if not rule:
        return None
    original = (rec["params"].get(rule["param"]) or [None])[0]
    rc = rec["extra"].get("results", rec["extra"].get("result_count"))
    result_count = int(rc) if rc is not None and rc.isdigit() else None
    user = rec["extra"].get("user")
    user = user if user and user != "-" else None
    jid = (rec["params"].get("jid") or [None])[0]
    browser, os_ = ua_info(rec["ua"])
    return {
        "sourceEventId": line_hash, "source": source,
        "userKey": f"user:{user}" if user else f"ip:{rec['ip']}",
        "identity": "VERIFIED" if user else "ESTIMATED_IP", "clientIp": rec["ip"],
        "endpoint": rule["path"], "category": rule["category"], "kind": rule["kind"],
        "originalQuery": display_keyword(original), "normalizedQuery": normalize_keyword(original),
        "jid": jid if jid and re.fullmatch(r"[0-9A-Za-z-]{1,32}", jid) else None,
        "httpStatus": rec["status"], "searchStatus": classify_status(rec["status"], result_count),
        "resultCount": result_count, "responseSize": rec["size"], "browser": browser, "os": os_,
        "searchedAt": rec["time"].strftime("%Y-%m-%dT%H:%M:%S.000Z"), "day": local_day(rec["time"], tz),
    }


# ---------------------------------------------------------------------
# อ่านไฟล์ต่อจาก checkpoint
# ---------------------------------------------------------------------


def _read_range(path, inode, start, end, batch_lines):
    """[start, end) -> (lines, inode, end_offset) ทีละ batch เฉพาะบรรทัดที่มี \\n ปิดท้าย"""
    if end <= start:
        yield [], inode, start
        return
    yielded = False
    with open(path, "rb") as f:
        f.seek(start)
        pos, rest, lines = start, b"", []
        remaining = end - start
        while remaining > 0:
            chunk = f.read(min(1 << 20, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            buf = rest + chunk
            parts = buf.split(b"\n")
            rest = parts.pop()
            for p in parts:
                pos += len(p) + 1
                lines.append(p.rstrip(b"\r").decode("utf-8", "replace"))
                if len(lines) >= batch_lines:
                    yield lines, inode, pos
                    yielded, lines = True, []
        if lines or not yielded:
            yield lines, inode, pos


def _find_by_inode(folder, inode, skip):
    try:
        names = os.listdir(folder)
    except OSError:
        return None
    for n in names:
        p = os.path.join(folder, n)
        if n.endswith(".gz") or p == skip:
            continue
        try:
            st = os.stat(p)
        except OSError:
            continue
        if str(st.st_ino) == inode and os.path.isfile(p):
            return p
    return None


def read_increment(path, cp, batch_lines, notes):
    """อ่านต่อจาก checkpoint {inode, offset} · rotate -> อ่านไฟล์เดิมที่เหลือก่อน · truncate -> เริ่มใหม่"""
    try:
        st = os.stat(path)
    except OSError as e:
        notes.append(("warn", f"ไม่พบไฟล์ / อ่านไม่ได้: {e}"))
        return
    inode, start = str(st.st_ino), 0
    if cp and cp["inode"] == inode:
        if st.st_size < cp["offset"]:
            notes.append(("warn", f"{os.path.basename(path)} เล็กลง (truncate) -> อ่านใหม่ตั้งแต่ต้น"))
        else:
            start = int(cp["offset"])
    elif cp:
        old = _find_by_inode(os.path.dirname(path), cp["inode"], path)
        if old:
            notes.append(("info", f"{os.path.basename(path)} ถูก rotate -> อ่านส่วนที่เหลือจาก {os.path.basename(old)}"))
            yield from _read_range(old, cp["inode"], int(cp["offset"]), os.stat(old).st_size, batch_lines)
        else:
            notes.append(("warn", f"{os.path.basename(path)} ถูกแทนที่ / rotate และไม่พบไฟล์เดิม -> อ่านใหม่ตั้งแต่ต้น (บรรทัดซ้ำถูกข้าม)"))
    yield from _read_range(path, inode, start, st.st_size, batch_lines)


# ---------------------------------------------------------------------
# อ่านไฟล์บนเครื่องเป้าหมายผ่าน SSH (ตั้งที่แท็บ Log ของเครื่อง)
# ---------------------------------------------------------------------

SSH_CHUNK = 16 << 20
WILDCARDS = "*?["


def ssh_sources(config):
    """[(target, log)] ที่ติ๊ก analytics ในแท็บ Log ของเครื่อง Linux (SSH) ที่ไม่ได้หยุดไว้"""
    out = []
    for t in config.get("targets") or []:
        if not isinstance(t, dict) or str(t.get("type") or "ssh") != "ssh" or t.get("paused"):
            continue
        for lg in t.get("logs") or []:
            if isinstance(lg, dict) and lg.get("analytics") and str(lg.get("path") or "").startswith("/"):
                out.append((t, lg))
    return out


def _ssh():
    import ssh_client
    return ssh_client


def read_remote_increment(target, path, cp, notes, chunk=SSH_CHUNK, ssh=None):
    """เหมือน read_increment แต่อ่านไฟล์บนเครื่องเป้าหมาย (tail -c + head -c ทีละ chunk) · ไฟล์เล็กลง = rotate -> เริ่มใหม่"""
    ssh = ssh or _ssh()
    size = int(ssh.remote_stat(target, path))
    start = int(cp["offset"]) if cp else 0
    if start > size:
        notes.append(("warn", f"{os.path.basename(path)} เล็กลง (rotate / truncate) -> อ่านใหม่ตั้งแต่ต้น"))
        start = 0
    if start >= size:
        yield [], "ssh", start
        return
    pos, rest = start, b""
    while pos < size:
        n = min(chunk, size - pos)
        data = ssh.run_ssh_bytes(target, f"tail -c +{pos + 1} -- '{path}' | head -c {n}")
        if len(data) != n:
            raise RuntimeError(f"อ่านไม่ครบ: ต้องการ {n} ได้ {len(data)} ไบต์")
        buf_start = pos - len(rest)
        buf = rest + data
        pos += n
        cut = buf.rfind(b"\n")
        if cut < 0:
            rest = buf
            continue
        rest = buf[cut + 1:]
        yield [x.rstrip(b"\r").decode("utf-8", "replace") for x in buf[:cut].split(b"\n")], "ssh", buf_start + cut + 1


# ---------------------------------------------------------------------
# ฐานข้อมูล (SQLite ไฟล์เดียว · puller เขียนคนเดียว · central-api อ่านอย่างเดียว)
# ---------------------------------------------------------------------

COUNT_COLS = "total INTEGER NOT NULL, success INTEGER NOT NULL, noResult INTEGER NOT NULL, failed INTEGER NOT NULL, denied INTEGER NOT NULL, unknown INTEGER NOT NULL"
SCHEMA = f"""
CREATE TABLE IF NOT EXISTS SearchEvent (
  id INTEGER PRIMARY KEY AUTOINCREMENT, sourceEventId TEXT NOT NULL UNIQUE, source TEXT NOT NULL,
  userKey TEXT NOT NULL, identity TEXT NOT NULL, clientIp TEXT NOT NULL, endpoint TEXT NOT NULL,
  category TEXT NOT NULL, kind TEXT NOT NULL, originalQuery TEXT, normalizedQuery TEXT, jid TEXT,
  httpStatus INTEGER NOT NULL, searchStatus TEXT NOT NULL, resultCount INTEGER, responseSize INTEGER,
  browser TEXT, os TEXT, searchedAt TEXT NOT NULL, day TEXT NOT NULL,
  actionId TEXT, isPrimary INTEGER NOT NULL DEFAULT 0, actionStatus TEXT, actionCategories TEXT, actionJid TEXT);
CREATE INDEX IF NOT EXISTS SearchEvent_day ON SearchEvent(day);
CREATE INDEX IF NOT EXISTS SearchEvent_user ON SearchEvent(userKey, searchedAt);
CREATE TABLE IF NOT EXISTS DailyUserSummary (day TEXT NOT NULL, userKey TEXT NOT NULL, identity TEXT NOT NULL,
  userLabel TEXT NOT NULL, kind TEXT NOT NULL, {COUNT_COLS}, uniqueKeywords INTEGER NOT NULL, lastSearchedAt TEXT NOT NULL,
  PRIMARY KEY (day, userKey, kind));
CREATE INDEX IF NOT EXISTS DailyUserSummary_user ON DailyUserSummary(userKey, day);
CREATE TABLE IF NOT EXISTS DailyUserKeywordSummary (day TEXT NOT NULL, userKey TEXT NOT NULL, category TEXT NOT NULL,
  normalizedKeyword TEXT NOT NULL, displayKeyword TEXT, {COUNT_COLS}, lastSearchedAt TEXT NOT NULL,
  PRIMARY KEY (day, userKey, category, normalizedKeyword));
CREATE INDEX IF NOT EXISTS DailyUserKeywordSummary_user ON DailyUserKeywordSummary(userKey, day);
CREATE TABLE IF NOT EXISTS DailyKeywordSummary (day TEXT NOT NULL, category TEXT NOT NULL, normalizedKeyword TEXT NOT NULL,
  displayKeyword TEXT, {COUNT_COLS}, uniqueUsers INTEGER NOT NULL, PRIMARY KEY (day, category, normalizedKeyword));
CREATE TABLE IF NOT EXISTS DailyCompanySummary (day TEXT NOT NULL, jid TEXT NOT NULL, companyName TEXT,
  {COUNT_COLS}, uniqueUsers INTEGER NOT NULL, firstSearchedAt TEXT NOT NULL, lastSearchedAt TEXT NOT NULL, PRIMARY KEY (day, jid));
CREATE INDEX IF NOT EXISTS DailyCompanySummary_jid ON DailyCompanySummary(jid, day);
CREATE TABLE IF NOT EXISTS DailyUserCompanySummary (day TEXT NOT NULL, userKey TEXT NOT NULL, jid TEXT NOT NULL,
  total INTEGER NOT NULL, lastSearchedAt TEXT NOT NULL, PRIMARY KEY (day, userKey, jid));
CREATE INDEX IF NOT EXISTS DailyUserCompanySummary_jid ON DailyUserCompanySummary(jid, day);
CREATE INDEX IF NOT EXISTS DailyUserCompanySummary_user ON DailyUserCompanySummary(userKey, day);
CREATE TABLE IF NOT EXISTS DailyCategorySummary (day TEXT NOT NULL, category TEXT NOT NULL, kind TEXT NOT NULL,
  {COUNT_COLS}, uniqueUsers INTEGER NOT NULL, PRIMARY KEY (day, category));
CREATE TABLE IF NOT EXISTS MonthlyUserSummary (month TEXT NOT NULL, userKey TEXT NOT NULL, identity TEXT NOT NULL,
  userLabel TEXT NOT NULL, kind TEXT NOT NULL, {COUNT_COLS}, activeDays INTEGER NOT NULL, lastSearchedAt TEXT NOT NULL,
  PRIMARY KEY (month, userKey, kind));
CREATE TABLE IF NOT EXISTS MonthlyKeywordSummary (month TEXT NOT NULL, category TEXT NOT NULL, normalizedKeyword TEXT NOT NULL,
  displayKeyword TEXT, {COUNT_COLS}, uniqueUsers INTEGER NOT NULL, PRIMARY KEY (month, category, normalizedKeyword));
CREATE TABLE IF NOT EXISTS MonthlySummary (month TEXT PRIMARY KEY, complete INTEGER NOT NULL, builtAt TEXT NOT NULL,
  data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS SearchDay (day TEXT PRIMARY KEY, eventCount INTEGER NOT NULL DEFAULT 0, aggregatedAt TEXT,
  verifiedAt TEXT, monthAggregatedAt TEXT, rawDeletedAt TEXT);
CREATE TABLE IF NOT EXISTS SearchLogCheckpoint (source TEXT PRIMARY KEY, path TEXT NOT NULL, inode TEXT NOT NULL,
  "offset" INTEGER NOT NULL, size INTEGER, updatedAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS SearchSyncRun (id INTEGER PRIMARY KEY AUTOINCREMENT, triggeredBy TEXT NOT NULL,
  startedAt TEXT NOT NULL, finishedAt TEXT, status TEXT NOT NULL, linesRead INTEGER NOT NULL DEFAULT 0,
  bytesRead INTEGER NOT NULL DEFAULT 0, bytesTotal INTEGER NOT NULL DEFAULT 0, eventsAdded INTEGER NOT NULL DEFAULT 0,
  daysAggregated INTEGER NOT NULL DEFAULT 0, rawDeleted INTEGER NOT NULL DEFAULT 0, error TEXT, notes TEXT);
"""

STATUS_SQL = """SUM(searchStatus='SUCCESS'), SUM(searchStatus='NO_RESULT'), SUM(searchStatus='ERROR'),
  SUM(searchStatus='DENIED'), SUM(searchStatus='UNKNOWN')"""
SUMS = "SUM(total), SUM(success), SUM(noResult), SUM(failed), SUM(denied), SUM(unknown)"
ACTION_STATUS_SQL = """SUM(st='SUCCESS'), SUM(st='NO_RESULT'), SUM(st='ERROR'), SUM(st='DENIED'), SUM(st='UNKNOWN')"""
ACTIONS = """(SELECT *, COALESCE(actionStatus, searchStatus) AS st,
    CASE WHEN kind='search' THEN COALESCE(actionCategories, category) ELSE category END AS scope
  FROM SearchEvent WHERE day=? AND (kind='suggest' OR isPrimary=1))"""
COUNTS = "total, success, noResult, failed, denied, unknown"
EVENT_COLS = ("sourceEventId", "source", "userKey", "identity", "clientIp", "endpoint", "category", "kind",
              "originalQuery", "normalizedQuery", "jid", "httpStatus", "searchStatus", "resultCount", "responseSize",
              "browser", "os", "searchedAt", "day")


def connect(path=None):
    db = sqlite3.connect(path or DB_FILE, timeout=30, isolation_level=None)  # autocommit + BEGIN เอง
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("PRAGMA synchronous=NORMAL")
    db.executescript(SCHEMA)
    cols = {r[1] for r in db.execute("PRAGMA table_info(SearchEvent)")}
    for c, t in (("actionId", "TEXT"), ("isPrimary", "INTEGER NOT NULL DEFAULT 0"), ("actionStatus", "TEXT"), ("actionCategories", "TEXT")):
        if c not in cols:                               # DB รุ่นก่อน -> เพิ่มคอลัมน์
            db.execute(f"ALTER TABLE SearchEvent ADD COLUMN {c} {t}")
    db.execute("CREATE INDEX IF NOT EXISTS SearchEvent_action ON SearchEvent(userKey, kind, isPrimary, searchedAt)")
    db.execute("CREATE INDEX IF NOT EXISTS SearchEvent_actionId ON SearchEvent(actionId)")
    if "actionJid" not in cols:
        # รุ่นก่อนยังไม่มีบริษัท (JID) ต่อการค้นหา -> เติมจาก raw ที่ยังมี แล้วให้สรุปวันเหล่านั้นใหม่
        db.execute("ALTER TABLE SearchEvent ADD COLUMN actionJid TEXT")
        db.execute("""UPDATE SearchEvent SET actionJid=(SELECT MAX(e2.jid) FROM SearchEvent e2 WHERE e2.actionId=SearchEvent.actionId)
            WHERE isPrimary=1""")
        mark_dirty(db, [r[0] for r in db.execute("SELECT DISTINCT day FROM SearchEvent")])
    return db


def _now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def finalized_days(db):
    return {r[0] for r in db.execute("SELECT day FROM SearchDay WHERE rawDeletedAt IS NOT NULL")}


def mark_dirty(db, days):
    for d in days:
        db.execute("INSERT OR IGNORE INTO SearchDay (day) VALUES (?)", (d,))
        db.execute("UPDATE SearchDay SET aggregatedAt=NULL, verifiedAt=NULL, monthAggregatedAt=NULL "
                   "WHERE day=? AND rawDeletedAt IS NULL", (d,))


# การค้นหา 1 ครั้งในแอป = เรียก API หลายตัวพร้อมกัน (หน้า /find ยิง บริษัท + บุคคล + จัดซื้อ + ข่าว ด้วยคำเดียวกัน)
# -> รวมเป็น 1 "action": ผู้ใช้เดียวกัน + คำค้นเดียวกัน + ภายใน ACTION_WINDOW วินาทีจาก call แรก
#    call แรก = isPrimary 1 (ใช้นับ "การค้นหา") · actionStatus = สถานะรวม · actionCategories = หมวดที่ค้นพร้อมกัน
#    สถิติรายหมวด (DailyCategorySummary) ยังนับต่อ call เพื่อดูว่า API ไหน error
ACTION_WINDOW = 10
STATUS_RANK = {"ERROR": 5, "DENIED": 4, "SUCCESS": 3, "NO_RESULT": 2, "UNKNOWN": 1}


def _ts(iso):
    return datetime.strptime(iso, "%Y-%m-%dT%H:%M:%S.000Z").replace(tzinfo=timezone.utc).timestamp()


def _find_action(db, actions, e):
    key = (e["userKey"], e["normalizedQuery"] or "")
    t = _ts(e["searchedAt"])
    a = actions.get(key)
    if a and 0 <= t - a["start"] <= ACTION_WINDOW:
        return a
    lo = datetime.fromtimestamp(t - ACTION_WINDOW, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    row = db.execute("""SELECT id, actionId, searchedAt, actionStatus, actionCategories, day FROM SearchEvent
        WHERE userKey=? AND kind='search' AND isPrimary=1 AND IFNULL(normalizedQuery,'')=? AND searchedAt BETWEEN ? AND ?
        ORDER BY searchedAt DESC LIMIT 1""", (e["userKey"], key[1], lo, e["searchedAt"])).fetchone()
    if not row:
        return None
    a = {"rowid": row[0], "id": row[1], "start": _ts(row[2]), "status": row[3], "cats": set((row[4] or "").split("+")) - {""},
         "day": row[5], "jid": db.execute("SELECT actionJid FROM SearchEvent WHERE id=?", (row[0],)).fetchone()[0]}
    actions[key] = a
    return a


def insert_events(db, events, actions=None):
    """INSERT OR IGNORE (sourceEventId unique) -> จำนวน call ที่เพิ่มจริง · รวม call เป็น action · วันที่มีของใหม่ = ต้องสรุปใหม่"""
    actions = {} if actions is None else actions
    added, days = 0, set()
    cols = EVENT_COLS + ("actionId", "isPrimary", "actionStatus", "actionCategories", "actionJid")
    sql = f"INSERT OR IGNORE INTO SearchEvent ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})"
    for e in events:
        base = tuple(e[c] for c in EVENT_COLS)
        if e["kind"] != "search":
            if db.execute(sql, base + (None, 0, None, None, None)).rowcount > 0:
                added += 1
                days.add(e["day"])
            continue
        a = _find_action(db, actions, e)
        if a:
            if db.execute(sql, base + (a["id"], 0, None, None, None)).rowcount == 0:
                continue
            a["cats"].add(e["category"])
            if STATUS_RANK.get(e["searchStatus"], 0) > STATUS_RANK.get(a["status"], 0):
                a["status"] = e["searchStatus"]
            a["jid"] = a.get("jid") or e["jid"]
            db.execute("UPDATE SearchEvent SET actionStatus=?, actionCategories=?, actionJid=? WHERE id=?",
                       (a["status"], "+".join(sorted(a["cats"])), a["jid"], a["rowid"]))
            days.update((e["day"], a["day"]))
        else:
            cur = db.execute(sql, base + (e["sourceEventId"], 1, e["searchStatus"], e["category"], e["jid"]))
            if cur.rowcount == 0:
                continue
            actions[(e["userKey"], e["normalizedQuery"] or "")] = {
                "rowid": cur.lastrowid, "id": e["sourceEventId"], "start": _ts(e["searchedAt"]),
                "status": e["searchStatus"], "cats": {e["category"]}, "day": e["day"], "jid": e["jid"]}
            days.add(e["day"])
        added += 1
    mark_dirty(db, days)
    return added


def dirty_days(db):
    return [r[0] for r in db.execute(
        "SELECT day FROM SearchDay WHERE rawDeletedAt IS NULL AND (verifiedAt IS NULL OR monthAggregatedAt IS NULL) ORDER BY day")]


def aggregate_day(db, day, now=None):
    """สรุป 1 วันจาก raw (ลบของเดิมก่อน -> รันซ้ำไม่นับซ้ำ) แล้วตรวจยอดกับ raw · ไม่ตรง -> ValueError"""
    now = now or _now()
    # ACTIONS = การค้นหา 1 ครั้ง (call แรกของ action) + autocomplete ทุก call · สถานะ = สถานะรวมของ action
    db.execute("DELETE FROM DailyUserSummary WHERE day=?", (day,))
    db.execute(f"""INSERT INTO DailyUserSummary (day, userKey, identity, userLabel, kind, {COUNTS}, uniqueKeywords, lastSearchedAt)
        SELECT day, userKey, MAX(identity), MAX(clientIp), kind, COUNT(*), {ACTION_STATUS_SQL}, COUNT(DISTINCT normalizedQuery), MAX(searchedAt)
        FROM {ACTIONS} GROUP BY day, userKey, kind""", (day,))
    db.execute("DELETE FROM DailyUserKeywordSummary WHERE day=?", (day,))
    db.execute(f"""INSERT INTO DailyUserKeywordSummary (day, userKey, category, normalizedKeyword, displayKeyword, {COUNTS}, lastSearchedAt)
        SELECT day, userKey, scope, normalizedQuery, MIN(originalQuery), COUNT(*), {ACTION_STATUS_SQL}, MAX(searchedAt)
        FROM {ACTIONS} WHERE kind='search' AND normalizedQuery IS NOT NULL
        GROUP BY day, userKey, scope, normalizedQuery""", (day,))
    db.execute("DELETE FROM DailyKeywordSummary WHERE day=?", (day,))
    db.execute(f"""INSERT INTO DailyKeywordSummary (day, category, normalizedKeyword, displayKeyword, {COUNTS}, uniqueUsers)
        SELECT day, category, normalizedKeyword, MIN(displayKeyword), {SUMS}, COUNT(*)
        FROM DailyUserKeywordSummary WHERE day=? GROUP BY day, category, normalizedKeyword""", (day,))
    # บริษัท (JID) ที่ถูกค้นหา: การค้นหาที่มี jid (ผู้ใช้เลือกบริษัทเฉพาะ) · ชื่อ = คำค้นของการค้นหานั้น
    db.execute("DELETE FROM DailyCompanySummary WHERE day=?", (day,))
    db.execute(f"""INSERT INTO DailyCompanySummary (day, jid, companyName, {COUNTS}, uniqueUsers, firstSearchedAt, lastSearchedAt)
        SELECT day, actionJid, MAX(originalQuery), COUNT(*), {ACTION_STATUS_SQL}, COUNT(DISTINCT userKey), MIN(searchedAt), MAX(searchedAt)
        FROM {ACTIONS} WHERE kind='search' AND actionJid IS NOT NULL GROUP BY day, actionJid""", (day,))
    db.execute("DELETE FROM DailyUserCompanySummary WHERE day=?", (day,))
    db.execute(f"""INSERT INTO DailyUserCompanySummary (day, userKey, jid, total, lastSearchedAt)
        SELECT day, userKey, actionJid, COUNT(*), MAX(searchedAt)
        FROM {ACTIONS} WHERE kind='search' AND actionJid IS NOT NULL GROUP BY day, userKey, actionJid""", (day,))
    db.execute("DELETE FROM DailyCategorySummary WHERE day=?", (day,))
    db.execute(f"""INSERT INTO DailyCategorySummary (day, category, kind, {COUNTS}, uniqueUsers)
        SELECT day, category, MAX(kind), COUNT(*), {STATUS_SQL}, COUNT(DISTINCT userKey)
        FROM SearchEvent WHERE day=? GROUP BY day, category""", (day,))
    raw = db.execute("SELECT COUNT(*) FROM SearchEvent WHERE day=?", (day,)).fetchone()[0]
    acts = db.execute(f"SELECT COUNT(*) FROM {ACTIONS}", (day,)).fetchone()[0]
    by_user = db.execute("SELECT COALESCE(SUM(total),0) FROM DailyUserSummary WHERE day=?", (day,)).fetchone()[0]
    by_cat = db.execute("SELECT COALESCE(SUM(total),0) FROM DailyCategorySummary WHERE day=?", (day,)).fetchone()[0]
    if raw != by_cat or acts != by_user:
        raise ValueError(f"สรุปวันที่ {day} ไม่ตรงกับ raw (call={raw}/{by_cat} การค้นหา={acts}/{by_user})")
    db.execute("""INSERT INTO SearchDay (day, eventCount, aggregatedAt, verifiedAt) VALUES (?, ?, ?, ?)
        ON CONFLICT(day) DO UPDATE SET eventCount=excluded.eventCount, aggregatedAt=excluded.aggregatedAt,
        verifiedAt=excluded.verifiedAt""", (day, raw, now, now))
    return raw


def aggregate_month(db, month, now=None):
    """สรุปเดือนจากตารางรายวัน (ไม่ต้องมี raw -> ทำซ้ำได้เสมอ ผลเท่าเดิม)"""
    now = now or _now()
    like = f"{month}-%"
    db.execute("DELETE FROM MonthlyUserSummary WHERE month=?", (month,))
    db.execute(f"""INSERT INTO MonthlyUserSummary (month, userKey, identity, userLabel, kind, {COUNTS}, activeDays, lastSearchedAt)
        SELECT ?, userKey, MAX(identity), MAX(userLabel), kind, {SUMS}, COUNT(*), MAX(lastSearchedAt)
        FROM DailyUserSummary WHERE day LIKE ? GROUP BY userKey, kind""", (month, like))
    db.execute("DELETE FROM MonthlyKeywordSummary WHERE month=?", (month,))
    db.execute(f"""INSERT INTO MonthlyKeywordSummary (month, category, normalizedKeyword, displayKeyword, {COUNTS}, uniqueUsers)
        SELECT ?, category, normalizedKeyword, MIN(displayKeyword), {SUMS}, COUNT(DISTINCT userKey)
        FROM DailyUserKeywordSummary WHERE day LIKE ? GROUP BY category, normalizedKeyword""", (month, like))
    db.execute("UPDATE SearchDay SET monthAggregatedAt=? WHERE day LIKE ? AND verifiedAt IS NOT NULL", (now, like))


SUMMARY_TOP = 10


def build_month_summary(db, month):
    """สรุปประจำเดือน (เก็บถาวร ดูย้อนหลัง): ตัวเลขหลัก + ผู้ใช้ / บริษัท Top 10 · คำนวณจากตารางรายวัน (ไม่ต้องมี raw)"""
    like = f"{month}-%"
    s = db.execute(f"SELECT {SUMS}, COUNT(DISTINCT userKey) FROM DailyUserSummary WHERE kind='search' AND day LIKE ?", (like,)).fetchone()
    comps = db.execute("SELECT COUNT(DISTINCT jid) FROM DailyUserCompanySummary WHERE day LIKE ?", (like,)).fetchone()[0]
    users = db.execute("""SELECT u.userKey, MAX(u.identity), SUM(u.total), SUM(u.success), SUM(u.failed),
            (SELECT COUNT(DISTINCT jid) FROM DailyUserCompanySummary c WHERE c.userKey=u.userKey AND c.day LIKE ?)
        FROM DailyUserSummary u WHERE u.kind='search' AND u.day LIKE ? GROUP BY u.userKey ORDER BY 3 DESC, 1 LIMIT ?""",
                       (like, like, SUMMARY_TOP)).fetchall()
    companies = db.execute("""SELECT c.jid, (SELECT companyName FROM DailyCompanySummary x WHERE x.jid=c.jid AND x.day LIKE ? ORDER BY day DESC LIMIT 1),
            SUM(c.total), (SELECT COUNT(DISTINCT userKey) FROM DailyUserCompanySummary u WHERE u.jid=c.jid AND u.day LIKE ?)
        FROM DailyCompanySummary c WHERE c.day LIKE ? GROUP BY c.jid ORDER BY 3 DESC, 1 LIMIT ?""",
                           (like, like, like, SUMMARY_TOP)).fetchall()
    keys = ("total", "success", "noResult", "failed", "denied", "unknown")
    return {"month": month, **{k: int(v or 0) for k, v in zip(keys, s[:6])}, "activeUsers": int(s[6] or 0), "uniqueCompanies": int(comps or 0),
            "topUsers": [{"userKey": r[0], "identity": r[1], "total": r[2], "success": r[3], "failed": r[4], "companies": r[5]} for r in users],
            "topCompanies": [{"jid": r[0], "name": r[1], "total": r[2], "uniqueUsers": r[3]} for r in companies]}


def summarize_months(db, today, months=(), now=None):
    """บันทึกสรุปประจำเดือน: เดือนที่เพิ่งสรุปใหม่ + เดือนที่ยังไม่มีสรุป + เดือนที่เคยบันทึกตอนยังไม่ครบเดือน (ครบแล้ว)
    complete = เดือนผ่านไปแล้ว (เทียบกับวันนี้) -> สรุปนั้นไม่เปลี่ยนอีก เว้นแต่มีข้อมูลของเดือนนั้นเข้ามาเพิ่ม"""
    now = now or _now()
    cur = today[:7]
    todo = set(months)
    todo |= {r[0] for r in db.execute("""SELECT DISTINCT substr(day,1,7) AS m FROM SearchDay WHERE verifiedAt IS NOT NULL
        AND substr(day,1,7) NOT IN (SELECT month FROM MonthlySummary)""")}
    todo |= {r[0] for r in db.execute("SELECT month FROM MonthlySummary WHERE complete=0 AND month < ?", (cur,))}
    for m in sorted(todo):
        db.execute("""INSERT INTO MonthlySummary (month, complete, builtAt, data) VALUES (?, ?, ?, ?)
            ON CONFLICT(month) DO UPDATE SET complete=excluded.complete, builtAt=excluded.builtAt, data=excluded.data""",
                   (m, int(m < cur), now, json.dumps(build_month_summary(db, m), ensure_ascii=False)))
    return len(todo)


def delete_old_raw(db, cutoff_day, now=None):
    """ลบ raw ของวันที่ < cutoff_day เฉพาะวันที่ตรวจแล้วและสรุปเดือนหลังตรวจแล้ว · summary ไม่ถูกแตะ"""
    now = now or _now()
    days = [r[0] for r in db.execute(
        """SELECT day FROM SearchDay WHERE day < ? AND rawDeletedAt IS NULL AND verifiedAt IS NOT NULL
           AND monthAggregatedAt IS NOT NULL AND monthAggregatedAt >= verifiedAt ORDER BY day""", (cutoff_day,))]
    deleted = 0
    for d in days:
        deleted += db.execute("DELETE FROM SearchEvent WHERE day=?", (d,)).rowcount
        db.execute("UPDATE SearchDay SET rawDeletedAt=? WHERE day=?", (now, d))
    return len(days), deleted


# ---------------------------------------------------------------------
# 1 รอบซิงก์
# ---------------------------------------------------------------------


def _tx(db, fn):
    db.execute("BEGIN IMMEDIATE")
    try:
        r = fn()
        db.execute("COMMIT")
        return r
    except BaseException:
        db.execute("ROLLBACK")
        raise


def sync(triggered_by="schedule", config=None, db=None, today=None, log=print):
    """อ่าน log ใหม่ -> raw -> สรุปวัน / เดือน -> ลบ raw เก่า · บันทึกผลใน SearchSyncRun · คืน dict สรุป"""
    s = settings(config)
    own = db is None
    db = db or connect()
    run_id = db.execute("INSERT INTO SearchSyncRun (triggeredBy, startedAt, status) VALUES (?, ?, 'RUNNING')",
                        (triggered_by, _now())).lastrowid
    notes, lines_read, bytes_read, added, days_done = [], 0, 0, 0, 0
    try:
        finalized = finalized_days(db)
        actions = {}
        total = 0
        plans = []
        for src in s["sources"]:
            name = str(src.get("name") or os.path.basename(src["path"]))
            cpath = host_to_container(src["path"])
            if not cpath:
                notes.append(("warn", f"{src['path']}: อยู่นอกโฟลเดอร์ที่ central มองเห็น ({HOST_ROOT})"))
                continue
            row = db.execute('SELECT inode, "offset" FROM SearchLogCheckpoint WHERE source=? AND path=?',
                             (name, src["path"])).fetchone()
            cp = {"inode": row[0], "offset": row[1]} if row else None
            try:
                size = os.stat(cpath).st_size
                total += max(0, size - (cp["offset"] if cp else 0))
            except OSError:
                size = None
            plans.append((name, src["path"], cpath, cp, size))
        # ไฟล์บนเครื่องเป้าหมาย (แท็บ Log ของเครื่อง) -> อ่านผ่าน SSH
        ssh = None
        for t, lg in ssh_sources(config if config is not None else load_config()):
            base = f"{t['name']}/{lg.get('name') or 'log'}"
            try:
                ssh = ssh or _ssh()
                files = ssh.list_remote_files(t, lg["path"]) if any(c in lg["path"] for c in WILDCARDS) else [lg["path"]]
            except Exception as e:  # noqa: BLE001
                notes.append(("warn", f"{base}: ต่อ SSH / หาไฟล์ไม่ได้: {e}"))
                continue
            if not files:
                notes.append(("warn", f"{base}: ไม่พบไฟล์ {lg['path']}"))
            for fpath in files:
                name = base if fpath == lg["path"] else f"{base}:{os.path.basename(fpath)}"
                row = db.execute('SELECT inode, "offset" FROM SearchLogCheckpoint WHERE source=? AND path=?', (name, fpath)).fetchone()
                cp = {"inode": row[0], "offset": row[1]} if row else None
                plans.append((name, fpath, None, cp, None, t))
        plans = [p if len(p) == 6 else p + (None,) for p in plans]
        db.execute("UPDATE SearchSyncRun SET bytesTotal=? WHERE id=?", (total, run_id))
        rules = s["endpoints"]
        paths = [r["path"] for r in rules]
        for name, hpath, cpath, cp, size, target in plans:
            src_notes = []
            prev = cp["offset"] if cp and (size is None or cp["offset"] <= size) else 0
            if target:
                reader = read_remote_increment(target, hpath, cp, src_notes, ssh=ssh)
            else:
                reader = read_increment(cpath, cp, BATCH_LINES, src_notes)
            try:
                for lines, inode, end in reader:
                    events = []
                    for line in lines:
                        if not any(p in line for p in paths):
                            continue
                        ev = to_event(parse_line(line), rules, name, hashlib.sha1(line.encode("utf-8", "replace")).hexdigest(), s["timezone"])
                        if ev and ev["day"] not in finalized:
                            events.append(ev)

                    def save(events=events, inode=inode, end=end):
                        n = insert_events(db, events, actions)
                        db.execute("""INSERT INTO SearchLogCheckpoint (source, path, inode, "offset", size, updatedAt)
                            VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(source) DO UPDATE SET path=excluded.path,
                            inode=excluded.inode, "offset"=excluded."offset", size=excluded.size, updatedAt=excluded.updatedAt""",
                                   (name, hpath, inode, end, size, _now()))
                        return n
                    added += _tx(db, save)
                    lines_read += len(lines)
                    bytes_read += max(0, end - prev)
                    prev = end
                    db.execute("UPDATE SearchSyncRun SET linesRead=?, bytesRead=?, eventsAdded=? WHERE id=?",
                               (lines_read, min(bytes_read, total), added, run_id))
            except Exception as e:  # noqa: BLE001  ไฟล์เดียวพัง (SSH / อ่านไม่ได้) ไม่ให้ทั้งรอบล้ม
                src_notes.append(("warn", f"อ่านไม่สำเร็จ: {e}"))
            notes += [(lv, f"{name}: {msg}") for lv, msg in src_notes]
        days = dirty_days(db)
        for d in days:
            _tx(db, lambda d=d: aggregate_day(db, d))
            days_done += 1
        for m in sorted({d[:7] for d in days}):
            _tx(db, lambda m=m: aggregate_month(db, m))
        today = today or local_day(datetime.now(timezone.utc), s["timezone"])
        _tx(db, lambda: summarize_months(db, today, {d[:7] for d in days}))
        cutoff = (datetime.strptime(today, "%Y-%m-%d") - timedelta(days=s["retention_days"] - 1)).strftime("%Y-%m-%d")
        _, raw_deleted = _tx(db, lambda: delete_old_raw(db, cutoff))
        warn = " · ".join(m for lv, m in notes if lv == "warn")
        db.execute("""UPDATE SearchSyncRun SET status='SUCCESS', finishedAt=?, linesRead=?, bytesRead=?, eventsAdded=?,
            daysAggregated=?, rawDeleted=?, error=?, notes=? WHERE id=?""",
                   (_now(), lines_read, total, added, days_done, raw_deleted, warn or None,
                    json.dumps([m for _, m in notes], ensure_ascii=False) if notes else None, run_id))
        log(f"[ANALYTICS] sync ok lines={lines_read} events+{added} days={days_done} raw-{raw_deleted}")
        return {"status": "SUCCESS", "lines": lines_read, "added": added, "days": days_done, "rawDeleted": raw_deleted, "notes": notes}
    except Exception as e:  # noqa: BLE001
        db.execute("UPDATE SearchSyncRun SET status='FAILED', finishedAt=?, linesRead=?, eventsAdded=?, daysAggregated=?, error=? WHERE id=?",
                   (_now(), lines_read, added, days_done, str(e)[:2000], run_id))
        log(f"[ANALYTICS ERROR] {e!r}")
        return {"status": "FAILED", "error": str(e)}
    finally:
        if own:
            db.close()


# ---------------------------------------------------------------------
# thread: รอบอัตโนมัติ + คำขอจากหน้าเว็บ
# ---------------------------------------------------------------------


def _take_request():
    try:
        with open(REQUEST_FILE, encoding="utf-8") as f:
            req = json.load(f)
        os.remove(REQUEST_FILE)
        return req if isinstance(req, dict) else {}
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        try:
            os.remove(REQUEST_FILE)
        except OSError:
            pass
        return {}


def _loop():
    try:
        db = connect()
        db.execute("UPDATE SearchSyncRun SET status='FAILED', finishedAt=?, error=? WHERE status='RUNNING'",
                   (_now(), "หยุดกลางคัน (central-puller restart) · รอบถัดไปทำต่อจาก checkpoint"))
        db.close()
    except Exception as e:  # noqa: BLE001
        print(f"[ANALYTICS ERROR] เปิดฐานข้อมูลไม่ได้: {e!r}")
    last = 0.0
    time.sleep(30)
    while True:
        try:
            s = settings()
            req = _take_request()
            has = s["sources"] or ssh_sources(load_config())
            due = s["enabled"] and has and time.time() - last >= s["interval_minutes"] * 60
            if req is not None or due:
                last = time.time()
                sync("manual" if req is not None else "schedule")
        except Exception as e:  # noqa: BLE001
            print(f"[ANALYTICS ERROR] {e!r}")
        time.sleep(TICK)


def start():
    threading.Thread(target=_loop, daemon=True, name="search-analytics").start()
    print("[ANALYTICS] started")
