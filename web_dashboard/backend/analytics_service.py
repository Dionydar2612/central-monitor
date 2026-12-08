"""
analytics_service.py - หน้า User Analytics (/analytics) ฝั่ง central-api (อ่านอย่างเดียว)
===========================================================================================

ข้อมูลมาจาก data/state/search_analytics.db ที่ central-puller (puller/search_analytics.py) อ่าน access log แล้วสรุปไว้
ทุก query อ่านจากตารางสรุป (รายวัน / รายเดือน) ไม่คำนวณจาก log ตอนเปิดหน้า · raw (SearchEvent) ใช้แค่ประวัติล่าสุดของผู้ใช้

ตั้งค่า (admin) -> puller.yaml หัวข้อ search_analytics (sources / interval_minutes / retention_days / enabled)
เลือกไฟล์ log: browse() แสดงโฟลเดอร์ / ไฟล์ใต้ CENTRAL_LOG_ROOT (บนเครื่อง) ที่ mount ไว้ที่ /hostfs (อ่านอย่างเดียว)
กดซิงก์: เขียน data/state/search_analytics.request -> puller เห็นภายใน ~10 วินาที
"""

import csv
import io
import json
import os
import re
import sqlite3
import time
from datetime import date, datetime, timedelta, timezone

from ruamel.yaml.comments import CommentedMap, CommentedSeq

import targets_service
from settings import STATE_DIR

DB_FILE = os.environ.get("CENTRAL_ANALYTICS_DB", os.path.join(STATE_DIR, "search_analytics.db"))
REQUEST_FILE = os.path.join(STATE_DIR, "search_analytics.request")
HOST_ROOT = os.environ.get("CENTRAL_LOG_ROOT_HOST", "/home").rstrip("/") or "/"
MOUNT_ROOT = os.environ.get("CENTRAL_LOG_ROOT_MOUNT", "/hostfs").rstrip("/") or "/"
DEFAULTS = {"enabled": True, "interval_minutes": 60, "retention_days": 30, "timezone": "Asia/Bangkok"}
LIMITS = {"interval_minutes": (5, 1440), "retention_days": (1, 365)}
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$")
DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MONTH_RE = re.compile(r"^\d{4}-\d{2}$")
MAX_SOURCES = 10
SUMS = "SUM(total) AS total, SUM(success) AS success, SUM(noResult) AS noResult, SUM(failed) AS failed, SUM(denied) AS denied, SUM(unknown) AS unknown"
CATEGORY = {"company": "บริษัท", "person": "บุคคล", "procurement": "จัดซื้อจัดจ้าง", "news": "ข่าว",
            "sales_leads": "Sales leads", "company_suggest": "Autocomplete บริษัท", "person_suggest": "Autocomplete บุคคล"}


def cat_label(c):
    """หมวด / ชุดหมวดของการค้นหา 1 ครั้ง (เช่น company+news+person+procurement = ค้นหารวมในหน้า /find)"""
    parts = [x for x in str(c or "").split("+") if x]
    if len(parts) >= 4:
        return "ค้นหารวม"
    return " + ".join(CATEGORY.get(x, x) for x in parts) or "-"


class ValidationError(Exception):
    def __init__(self, errors):
        super().__init__("validation")
        self.errors = errors


# ---------------------------------------------------------------------
# ฐานข้อมูล (อ่านอย่างเดียว · ยังไม่มีไฟล์ = ยังไม่เคยซิงก์ -> ผลว่าง)
# ---------------------------------------------------------------------


def _rows(sql, params=()):
    if not os.path.exists(DB_FILE):
        return []
    db = sqlite3.connect(f"file:{DB_FILE}?mode=ro", uri=True, timeout=10)
    db.row_factory = sqlite3.Row
    try:
        return [dict(r) for r in db.execute(sql, params)]
    except sqlite3.OperationalError as e:      # ตารางยังไม่ถูกสร้าง (puller ยังไม่เคยเริ่ม)
        if "no such table" in str(e):
            return []
        raise
    finally:
        db.close()


def _one(sql, params=()):
    r = _rows(sql, params)
    return r[0] if r else {}


def _n(v):
    return int(v or 0)


def counts(r):
    total, success = _n(r.get("total")), _n(r.get("success"))
    return {"total": total, "success": success, "noResult": _n(r.get("noResult")), "failed": _n(r.get("failed")),
            "denied": _n(r.get("denied")), "unknown": _n(r.get("unknown")),
            "successRate": round(success * 100 / total, 1) if total else None}


def mask_ip(ip):
    if re.fullmatch(r"\d+\.\d+\.\d+\.\d+", ip or ""):
        return re.sub(r"\.\d+\.\d+$", ".x.x", ip)
    if ":" in (ip or ""):
        return ":".join(ip.split(":")[:3]) + ":…"
    return ip or ""


def user_view(r, full_ip=False):
    """ผู้ใช้: log ไม่มีตัวตนจริง -> ประมาณการจาก IP (ESTIMATED_IP) · user=<id> ใน log -> VERIFIED"""
    key = r["userKey"]
    verified = r.get("identity") == "VERIFIED"
    ident = key.split(":", 1)[1] if ":" in key else key
    return {"userKey": key, "identity": "VERIFIED" if verified else "ESTIMATED_IP",
            "name": ident if verified else f"IP {ident if full_ip else mask_ip(ident)}",
            "email": ident if verified and "@" in ident else None}


# ---------------------------------------------------------------------
# ตั้งค่า (puller.yaml -> search_analytics)
# ---------------------------------------------------------------------


def _doc():
    return targets_service._load_doc(targets_service._yaml())


def get_settings(doc=None):
    sa = targets_service._plain((doc if doc is not None else _doc()).get("search_analytics") or {})
    sa = sa if isinstance(sa, dict) else {}
    out = {k: sa.get(k, v) for k, v in DEFAULTS.items()}
    out["enabled"] = sa.get("enabled", True) is not False
    out["sources"] = [{"name": str(s.get("name") or ""), "path": str(s.get("path") or "")}
                      for s in sa.get("sources") or [] if isinstance(s, dict)]
    out["endpoints"] = sa.get("endpoints") if isinstance(sa.get("endpoints"), list) else None
    out["root"] = HOST_ROOT
    for s in out["sources"]:
        s.update(_file_info(s["path"]))
    out["targetLogs"] = target_logs(doc)
    return out


def target_logs(doc=None):
    """log ที่ติ๊ก "สถิติการค้นหา" ในแท็บ Log ของเครื่อง (Settings > Edit) -> puller อ่านผ่าน SSH"""
    d = doc if doc is not None else _doc()
    cps = {r["source"]: r for r in _rows('SELECT source, path, "offset", updatedAt FROM SearchLogCheckpoint')}
    out = []
    for t in targets_service._plain(d.get("targets") or []):
        if not isinstance(t, dict) or str(t.get("type") or "ssh") != "ssh":
            continue
        for lg in t.get("logs") or []:
            if isinstance(lg, dict) and lg.get("analytics"):
                key = f"{t.get('name')}/{lg.get('name') or 'log'}"
                cp = [c for k, c in cps.items() if k == key or k.startswith(key + ":")]
                out.append({"target": t.get("name"), "name": lg.get("name"), "path": lg.get("path"),
                            "paused": bool(t.get("paused")), "lastRead": max((c["updatedAt"] for c in cp), default=None),
                            "bytesRead": sum(int(c["offset"] or 0) for c in cp)})
    return out


def host_to_container(path):
    p = os.path.normpath(str(path or ""))
    if not p.startswith("/") or ".." in p.split("/"):
        return None
    if HOST_ROOT != "/" and p != HOST_ROOT and not p.startswith(HOST_ROOT + "/"):
        return None
    rel = p[len(HOST_ROOT):] if HOST_ROOT != "/" else p
    return MOUNT_ROOT + rel if rel else MOUNT_ROOT


def _file_info(path):
    c = host_to_container(path)
    if not c:
        return {"ok": False, "error": f"อยู่นอกโฟลเดอร์ที่ central มองเห็น ({HOST_ROOT})"}
    try:
        st = os.stat(c)
    except FileNotFoundError:
        return {"ok": False, "error": "ไม่พบไฟล์"}
    except PermissionError:
        return {"ok": False, "error": "ไม่มีสิทธิ์อ่าน"}
    if not os.path.isfile(c):
        return {"ok": False, "error": "ไม่ใช่ไฟล์"}
    if not os.access(c, os.R_OK):
        return {"ok": False, "error": "ไม่มีสิทธิ์อ่าน"}
    return {"ok": True, "size": st.st_size, "modified": datetime.fromtimestamp(st.st_mtime, timezone.utc).isoformat()}


def update_settings(payload):
    """บันทึกการตั้งค่า (admin) · ตรวจทุกช่องก่อนเขียน puller.yaml"""
    p = payload if isinstance(payload, dict) else {}
    errors, vals = {}, {}
    for k, (lo, hi) in LIMITS.items():
        if k in p:
            try:
                v = int(p[k])
            except (TypeError, ValueError):
                v = None
            if v is None or not lo <= v <= hi:
                errors[k] = f"ต้องเป็นตัวเลข {lo}-{hi}"
            else:
                vals[k] = v
    if "enabled" in p:
        vals["enabled"] = bool(p["enabled"])
    sources = None
    if "sources" in p:
        raw = p["sources"] if isinstance(p["sources"], list) else []
        if len(raw) > MAX_SOURCES:
            errors["sources"] = f"ได้สูงสุด {MAX_SOURCES} ไฟล์"
        sources, names = [], set()
        for i, s in enumerate(raw[:MAX_SOURCES]):
            s = s if isinstance(s, dict) else {}
            path = os.path.normpath(str(s.get("path") or "").strip()) if str(s.get("path") or "").strip() else ""
            name = str(s.get("name") or "").strip() or re.sub(r"[^A-Za-z0-9._-]", "-", os.path.basename(path))[:60]
            if not path:
                errors[f"sources.{i}.path"] = "ใส่ path ของไฟล์ log"
                continue
            if not host_to_container(path):
                errors[f"sources.{i}.path"] = f"ต้องอยู่ใต้ {HOST_ROOT}"
            if not NAME_RE.match(name or ""):
                errors[f"sources.{i}.name"] = "ชื่อใช้ A-Z a-z 0-9 . _ - (ไม่เกิน 60 ตัว)"
            elif name in names:
                errors[f"sources.{i}.name"] = "ชื่อซ้ำ"
            names.add(name)
            sources.append({"name": name, "path": path})
    if errors:
        raise ValidationError(errors)
    y = targets_service._yaml()
    with targets_service._locked():
        doc = targets_service._load_doc(y)
        sa = doc.get("search_analytics")
        if not isinstance(sa, dict):
            sa = CommentedMap()
            doc["search_analytics"] = sa
        for k, v in vals.items():
            sa[k] = v
        if sources is not None:
            seq = CommentedSeq()
            for s in sources:
                m = CommentedMap(s)
                m.fa.set_flow_style()
                seq.append(m)
            sa["sources"] = seq
        targets_service._write_doc(y, doc)
    return get_settings()


def browse(path=None):
    """รายการโฟลเดอร์ / ไฟล์ใต้ CENTRAL_LOG_ROOT ให้เลือก log (ซ่อนไฟล์ / โฟลเดอร์ที่ขึ้นต้นด้วย .)"""
    p = os.path.normpath(str(path or HOST_ROOT))
    c = host_to_container(p)
    if not c:
        p, c = HOST_ROOT, MOUNT_ROOT
    if os.path.isfile(c):
        p, c = os.path.dirname(p), os.path.dirname(c)
    try:
        names = sorted(os.listdir(c))
    except FileNotFoundError:
        raise ValidationError({"path": "ไม่พบโฟลเดอร์ (ตรวจ CENTRAL_LOG_ROOT ใน docker/.env)"})
    except PermissionError:
        raise ValidationError({"path": "ไม่มีสิทธิ์อ่านโฟลเดอร์นี้"})
    dirs, files = [], []
    for n in names:
        if n.startswith("."):
            continue
        full = os.path.join(c, n)
        try:
            st = os.stat(full)
        except OSError:
            continue
        hp = (p.rstrip("/") + "/" + n) if p != "/" else "/" + n
        if os.path.isdir(full):
            dirs.append({"name": n, "path": hp})
        elif os.path.isfile(full):
            files.append({"name": n, "path": hp, "size": st.st_size,
                          "modified": datetime.fromtimestamp(st.st_mtime, timezone.utc).isoformat(),
                          "log": bool(re.search(r"(access|log)", n, re.I))})
    parent = os.path.dirname(p) if p != HOST_ROOT and host_to_container(os.path.dirname(p)) else None
    return {"root": HOST_ROOT, "path": p, "parent": parent, "dirs": dirs[:500], "files": files[:500]}


def request_sync(by):
    """ขอให้ puller ซิงก์ทันที (ไฟล์คำขอ) · กำลังซิงก์อยู่ -> ไม่ซ้ำ"""
    st = sync_status()
    if st["running"]:
        return False, "กำลังซิงก์อยู่"
    with open(REQUEST_FILE, "w", encoding="utf-8") as f:
        json.dump({"by": by, "at": time.time()}, f)
    return True, "เริ่มซิงก์ภายใน ~10 วินาที"


def sync_status():
    s = get_settings()
    last = _one("SELECT * FROM SearchSyncRun ORDER BY id DESC LIMIT 1") or None
    ok = _one("SELECT * FROM SearchSyncRun WHERE status='SUCCESS' ORDER BY id DESC LIMIT 1")
    rng = _one("SELECT MIN(day) AS first, MAX(day) AS last FROM SearchDay")
    raw = _one("SELECT MIN(day) AS first, COUNT(*) AS c FROM SearchEvent")
    cps = _rows('SELECT source, path, inode, "offset", size, updatedAt FROM SearchLogCheckpoint')
    last_ok = ok.get("finishedAt")
    next_at = None
    if s["enabled"] and (s["sources"] or s["targetLogs"]) and last and last.get("startedAt"):
        t = datetime.fromisoformat(last["startedAt"].replace("Z", "+00:00")) + timedelta(minutes=int(s["interval_minutes"]))
        next_at = t.isoformat()
    stale = True
    if last_ok:
        age = (datetime.now(timezone.utc) - datetime.fromisoformat(last_ok.replace("Z", "+00:00"))).total_seconds()
        stale = age > 2 * int(s["interval_minutes"]) * 60 + 600
    s["sources"] = s["sources"] or s["targetLogs"]
    return {
        "enabled": s["enabled"], "configured": bool(s["sources"] or s["targetLogs"]), "running": bool(last and last["status"] == "RUNNING"),
        "pending": os.path.exists(REQUEST_FILE), "intervalMinutes": s["interval_minutes"],
        "retentionDays": s["retention_days"], "timezone": s["timezone"], "lastRun": last, "lastSuccessAt": last_ok,
        "nextRunAt": next_at, "stale": stale and bool(s["sources"]), "dataFrom": rng.get("first"), "dataTo": rng.get("last"),
        "rawFrom": raw.get("first"), "rawEvents": _n(raw.get("c")), "checkpoints": cps,
    }


# ---------------------------------------------------------------------
# สถิติ
# ---------------------------------------------------------------------


def _range(frm, to):
    if (frm and not DAY_RE.match(frm)) or (to and not DAY_RE.match(to)):
        raise ValidationError({"range": "วันที่ต้องเป็น YYYY-MM-DD"})
    t = to or (_one("SELECT MAX(day) AS d FROM SearchDay").get("d") or date.today().isoformat())
    f = frm or (date.fromisoformat(t) - timedelta(days=29)).isoformat()
    if f > t:
        raise ValidationError({"range": "วันเริ่มต้องไม่เกินวันสิ้นสุด"})
    return f, t


def overview(frm=None, to=None):
    f, t = _range(frm, to)
    p = (f, t)
    # การค้นหา = action (API หลายตัวของการค้นหาเดียวกันนับ 1) จาก DailyUserSummary · รายหมวด = จำนวน call จาก DailyCategorySummary
    by_kind = {r["kind"]: r for r in _rows(f"SELECT kind, {SUMS} FROM DailyUserSummary WHERE day BETWEEN ? AND ? GROUP BY kind", p)}
    users = _n(_one("SELECT COUNT(DISTINCT userKey) AS c FROM DailyUserSummary WHERE kind='search' AND day BETWEEN ? AND ?", p).get("c"))
    daily = _rows(f"""SELECT day, {SUMS}, COUNT(DISTINCT userKey) AS users FROM DailyUserSummary
        WHERE kind='search' AND day BETWEEN ? AND ? GROUP BY day ORDER BY day""", p)
    start12 = (date.fromisoformat(t).replace(day=1) - timedelta(days=335)).replace(day=1).isoformat()
    monthly = _rows(f"""SELECT substr(day,1,7) AS month, {SUMS} FROM DailyUserSummary WHERE kind='search' AND day >= ? AND day <= ?
        GROUP BY substr(day,1,7) ORDER BY month""", (start12, t))
    cats = _rows(f"SELECT category, MAX(kind) AS kind, {SUMS} FROM DailyCategorySummary WHERE day BETWEEN ? AND ? GROUP BY category ORDER BY total DESC", p)
    top = _rows(f"""SELECT userKey, MAX(identity) AS identity, {SUMS}, COUNT(*) AS activeDays FROM DailyUserSummary
        WHERE kind='search' AND day BETWEEN ? AND ? GROUP BY userKey ORDER BY total DESC LIMIT 10""", p)
    tot = counts(by_kind.get("search", {}))
    return {
        "range": {"from": f, "to": t},
        "totals": {**tot, "activeUsers": users, "avgPerUser": round(tot["total"] / users, 1) if users else None},
        "suggest": counts(by_kind.get("suggest", {})),
        "daily": [{"day": d["day"], "users": _n(d["users"]), **counts(d)} for d in daily],
        "monthly": [{"month": m["month"], **counts(m)} for m in monthly],
        "byCategory": [{"category": c["category"], "label": cat_label(c["category"]), "kind": c["kind"], **counts(c)} for c in cats],
        "topUsers": [{**user_view(u), "activeDays": _n(u["activeDays"]), **counts(u)} for u in top],
        "topKeywords": top_keywords(f, t, limit=15),
    }


def top_keywords(frm=None, to=None, category=None, limit=20):
    f, t = _range(frm, to)
    params = [f, t] + ([category] if category else []) + [min(200, max(1, int(limit)))]
    rows = _rows(f"""SELECT category, normalizedKeyword, MIN(displayKeyword) AS keyword, {SUMS}, COUNT(DISTINCT userKey) AS users
        FROM DailyUserKeywordSummary WHERE day BETWEEN ? AND ? {'AND category=?' if category else ''}
        GROUP BY category, normalizedKeyword ORDER BY total DESC, keyword LIMIT ?""", params)
    return [{"category": k["category"], "label": cat_label(k["category"]), "keyword": k["keyword"],
             "uniqueUsers": _n(k["users"]), **counts(k)} for k in rows]


SORTS = {"total": "total DESC", "active": "activeDays DESC, total DESC", "last": "lastActive DESC",
         "failed": "failed DESC, total DESC", "name": "userKey"}


def users(frm=None, to=None, search="", sort="total", page=1, size=50):
    f, t = _range(frm, to)
    page, size = max(1, int(page or 1)), min(200, max(1, int(size or 50)))
    where, params = ["day BETWEEN ? AND ?"], [f, t]
    if search and search.strip():
        q = "%" + re.sub(r"[%_]", "", search.strip()) + "%"
        where.append("(userKey LIKE ? OR userLabel LIKE ?)")
        params += [q, q]
    base = f"FROM DailyUserSummary WHERE {' AND '.join(where)} GROUP BY userKey"
    total_rows = _n(_one(f"SELECT COUNT(*) AS c FROM (SELECT userKey {base})", params).get("c"))
    s = lambda col: f"SUM(CASE WHEN kind='search' THEN {col} ELSE 0 END) AS {col}"  # noqa: E731
    rows = _rows(f"""SELECT userKey, MAX(identity) AS identity, {', '.join(s(c) for c in ('total', 'success', 'noResult', 'failed', 'denied', 'unknown'))},
        SUM(CASE WHEN kind='suggest' THEN total ELSE 0 END) AS suggest, COUNT(DISTINCT day) AS activeDays,
        MAX(CASE WHEN kind='search' THEN lastSearchedAt END) AS lastSearch, MAX(lastSearchedAt) AS lastActive
        {base} ORDER BY {SORTS.get(sort, SORTS['total'])} LIMIT ? OFFSET ?""", params + [size, (page - 1) * size])
    return {"range": {"from": f, "to": t}, "page": page, "pageSize": size, "totalRows": total_rows,
            "rows": [{**user_view(u), **counts(u), "suggest": _n(u["suggest"]), "activeDays": _n(u["activeDays"]),
                      "lastSearch": u["lastSearch"], "lastActive": u["lastActive"]} for u in rows]}


def user_detail(key, frm=None, to=None):
    f, t = _range(frm, to)
    prof = _one("SELECT userKey, MAX(identity) AS identity, MIN(day) AS firstDay, MAX(lastSearchedAt) AS lastActive FROM DailyUserSummary WHERE userKey=?", (key,))
    if not prof.get("userKey"):
        return None
    tot = _one(f"SELECT {SUMS}, COUNT(*) AS activeDays, MAX(lastSearchedAt) AS lastSearch FROM DailyUserSummary WHERE userKey=? AND kind='search' AND day BETWEEN ? AND ?", (key, f, t))
    daily = _rows(f"SELECT day, {SUMS} FROM DailyUserSummary WHERE userKey=? AND kind='search' AND day BETWEEN ? AND ? GROUP BY day ORDER BY day", (key, f, t))
    monthly = _rows(f"SELECT month, {SUMS}, SUM(activeDays) AS activeDays FROM MonthlyUserSummary WHERE userKey=? AND kind='search' GROUP BY month ORDER BY month", (key,))
    clients = _rows("SELECT browser, os, COUNT(*) AS c FROM SearchEvent WHERE userKey=? GROUP BY browser, os ORDER BY c DESC LIMIT 5", (key,))
    kw = _rows(f"""SELECT category, normalizedKeyword, MIN(displayKeyword) AS keyword, {SUMS}, MAX(lastSearchedAt) AS lastSearch
        FROM DailyUserKeywordSummary WHERE userKey=? AND day BETWEEN ? AND ? GROUP BY category, normalizedKeyword
        ORDER BY total DESC, lastSearch DESC LIMIT 50""", (key, f, t))
    return {
        "range": {"from": f, "to": t},
        "user": {**user_view(prof, full_ip=True), "firstDay": prof["firstDay"], "lastActive": prof["lastActive"]},
        "totals": {**counts(tot), "activeDays": _n(tot.get("activeDays")), "lastSearch": tot.get("lastSearch")},
        "daily": [{"day": d["day"], **counts(d)} for d in daily],
        "monthly": [{"month": m["month"], "activeDays": _n(m["activeDays"]), **counts(m)} for m in monthly],
        "clients": [{"browser": c["browser"], "os": c["os"], "count": _n(c["c"])} for c in clients],
        "keywords": [{"category": k["category"], "label": cat_label(k["category"]), "keyword": k["keyword"],
                      "lastSearch": k["lastSearch"], **counts(k)} for k in kw],
    }


def user_history(key, page=1, size=50, kind="search"):
    """raw: มีเฉพาะช่วง retention (หลังจากนั้นเหลือแต่สถิติ)"""
    page, size = max(1, int(page or 1)), min(200, max(1, int(size or 50)))
    k = kind if kind in ("search", "suggest", "all") else "search"
    where, params = ("userKey=? AND (kind='suggest' OR isPrimary=1)", [key]) if k == "all" else \
        (("userKey=? AND kind='search' AND isPrimary=1", [key]) if k == "search" else ("userKey=? AND kind='suggest'", [key]))
    total = _n(_one(f"SELECT COUNT(*) AS c FROM SearchEvent WHERE {where}", params).get("c"))
    rows = _rows(f"""SELECT searchedAt, COALESCE(actionCategories, category) AS category, kind, originalQuery AS keyword,
        httpStatus, COALESCE(actionStatus, searchStatus) AS searchStatus, browser, os
        FROM SearchEvent WHERE {where} ORDER BY searchedAt DESC LIMIT ? OFFSET ?""", params + [size, (page - 1) * size])
    for r in rows:
        r["label"] = cat_label(r["category"])
    return {"retentionDays": get_settings()["retention_days"], "page": page, "pageSize": size, "totalRows": total, "rows": rows}


def month_list():
    rows = _rows(f"SELECT month, {SUMS}, COUNT(DISTINCT userKey) AS users FROM MonthlyUserSummary WHERE kind='search' GROUP BY month ORDER BY month DESC")
    out = []
    for i, m in enumerate(rows):
        prev = rows[i + 1] if i + 1 < len(rows) else None
        total = _n(m["total"])
        out.append({"month": m["month"], "activeUsers": _n(m["users"]), **counts(m),
                    "change": round((total - _n(prev["total"])) * 100 / _n(prev["total"]), 1) if prev and _n(prev["total"]) else None})
    return out


def month_detail(month, page=1, size=50):
    if not MONTH_RE.match(month or ""):
        raise ValidationError({"month": "เดือนต้องเป็น YYYY-MM"})
    lst = month_list()
    cur = next((m for m in lst if m["month"] == month), None)
    if not cur:
        return None
    prev = next((m for m in lst if m["month"] < month), None)
    page, size = max(1, int(page or 1)), min(200, max(1, int(size or 50)))
    us = _rows(f"""SELECT userKey, MAX(identity) AS identity, {SUMS}, SUM(activeDays) AS activeDays, MAX(lastSearchedAt) AS lastSearch
        FROM MonthlyUserSummary WHERE month=? AND kind='search' GROUP BY userKey ORDER BY total DESC LIMIT ? OFFSET ?""",
                (month, size, (page - 1) * size))
    kw = _rows("""SELECT category, displayKeyword AS keyword, total, success, noResult, failed, denied, unknown, uniqueUsers
        FROM MonthlyKeywordSummary WHERE month=? ORDER BY total DESC LIMIT 30""", (month,))
    cats = _rows(f"SELECT category, MAX(kind) AS kind, {SUMS} FROM DailyCategorySummary WHERE day LIKE ? GROUP BY category ORDER BY total DESC", (f"{month}-%",))
    daily = _rows(f"SELECT day, {SUMS} FROM DailyUserSummary WHERE kind='search' AND day LIKE ? GROUP BY day ORDER BY day", (f"{month}-%",))
    return {
        "month": month, "summary": cur, "previous": prev, "page": page, "pageSize": size,
        "users": [{**user_view(u), "activeDays": _n(u["activeDays"]), "lastSearch": u["lastSearch"], **counts(u)} for u in us],
        "keywords": [{"category": k["category"], "label": cat_label(k["category"]), "keyword": k["keyword"],
                      "uniqueUsers": _n(k["uniqueUsers"]), **counts(k)} for k in kw],
        "byCategory": [{"category": c["category"], "label": cat_label(c["category"]), "kind": c["kind"], **counts(c)} for c in cats],
        "daily": [{"day": d["day"], **counts(d)} for d in daily],
    }


# ---------------------------------------------------------------------
# CSV (กัน formula injection เมื่อเปิดใน Excel)
# ---------------------------------------------------------------------


def _cell(v):
    s = "" if v is None else str(v)
    return "'" + s if s[:1] in ("=", "+", "-", "@", "\t", "\r") else s


def to_csv(head, rows):
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\r\n")
    w.writerow(head)
    for r in rows:
        w.writerow([_cell(c) for c in r])
    return "﻿" + buf.getvalue()


def export_users(frm=None, to=None):
    f, t = _range(frm, to)
    out, page = [], 1
    while True:
        res = users(f, t, page=page, size=200)
        for u in res["rows"]:
            out.append([u["name"], "ยืนยันแล้ว" if u["identity"] == "VERIFIED" else "ประมาณการจาก IP", u["email"] or "",
                        u["total"], u["success"], u["noResult"], u["failed"], u["denied"], u["suggest"], u["activeDays"],
                        u["lastSearch"] or "", u["lastActive"] or ""])
        if page * 200 >= res["totalRows"]:
            break
        page += 1
    return f"user-activity_{f}_{t}.csv", to_csv(
        ["User", "Identity", "Email", "Total searches", "Success", "No results", "Errors", "Denied", "Autocomplete",
         "Active days", "Last search (UTC)", "Last active (UTC)"], out)


def export_month(month):
    d = month_detail(month, 1, 200)
    if not d:
        return None, None
    s = d["summary"]
    rows = [["summary", month, "", s["total"], s["success"], s["noResult"], s["failed"], s["denied"], s["activeUsers"]]]
    rows += [["category", c["label"], "", c["total"], c["success"], c["noResult"], c["failed"], c["denied"], ""] for c in d["byCategory"]]
    rows += [["user", u["name"], u["identity"], u["total"], u["success"], u["noResult"], u["failed"], u["denied"], u["activeDays"]] for u in d["users"]]
    rows += [["keyword", k["keyword"], k["label"], k["total"], k["success"], k["noResult"], k["failed"], k["denied"], k["uniqueUsers"]] for k in d["keywords"]]
    return f"search-monthly_{month}.csv", to_csv(
        ["Section", "Name", "Detail", "Total", "Success", "No results", "Errors", "Denied", "Users / active days"], rows)
