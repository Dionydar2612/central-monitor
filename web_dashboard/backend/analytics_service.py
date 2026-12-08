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


# =====================================================================
# Monthly Search Intelligence (หน้า รายเดือน): เดือนเดียว / เทียบหลายเดือน / ทั้งหมด
# ---------------------------------------------------------------------
# แหล่งความจริงเดียว = ตารางรายวัน (Daily*) · ช่วงใด ๆ = รวมรายวันของวันในช่วง (ไม่ใช้รายวัน + รายเดือนปนกัน -> ไม่นับซ้ำ)
# ค่าไม่ซ้ำ (ผู้ใช้ / บริษัท) = COUNT(DISTINCT) จากรายวันในช่วง · ไม่ต้องมี raw (ลบ raw แล้วผลเท่าเดิม)
# เดือนที่ "ไม่มีข้อมูล" (ก่อนเริ่มเก็บ / หลังข้อมูลล่าสุด) แยกจากเดือนที่มีการเก็บแต่ค้นหา 0 ครั้ง
# =====================================================================

_CACHE = {}


def _token():
    """เปลี่ยนเมื่อมีการซิงก์ใหม่ -> ล้าง cache"""
    r = _one("SELECT MAX(id) AS id, MAX(finishedAt) AS f FROM SearchSyncRun")
    mt = tuple(os.path.getmtime(x) if os.path.exists(x) else 0 for x in (DB_FILE, DB_FILE + "-wal"))
    return (r.get("id"), r.get("f")) + mt


def _cached(key, fn):
    tok = _token()
    hit = _CACHE.get(key)
    if hit and hit[0] == tok:
        return hit[1]
    val = fn()
    if len(_CACHE) > 200:
        _CACHE.clear()
    _CACHE[key] = (tok, val)
    return val


def _month_end(m):
    y, mo = int(m[:4]), int(m[5:7])
    nxt = date(y + (mo == 12), mo % 12 + 1, 1)
    return (nxt - timedelta(days=1)).isoformat()


def _month_list(a, b):
    out, y, m = [], int(a[:4]), int(a[5:7])
    while f"{y:04d}-{m:02d}" <= b and len(out) < 600:
        out.append(f"{y:04d}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def _pct(a, b):
    """เปลี่ยนเป็น % (หารศูนย์ -> None)"""
    return round((a - b) * 100 / b, 1) if b else None


def periods():
    """เดือนที่มีข้อมูล: ช่วงที่เก็บข้อมูล (เดือนแรก -> เดือนล่าสุด) · เดือนในช่วงที่ค้นหา 0 ครั้ง = 0 จริง
    complete = มีข้อมูลถึงวันสุดท้ายของเดือน หรือซิงก์สำเร็จหลังสิ้นเดือน (เดือนปัจจุบัน = ยังไม่ครบ)"""
    def run():
        rng = _one("SELECT MIN(day) AS f, MAX(day) AS l FROM SearchDay")
        if not rng.get("f"):
            return {"months": [], "first": None, "last": None, "dataTo": None, "latestComplete": None}
        tot = {r["m"]: r for r in _rows(f"""SELECT substr(day,1,7) AS m, {SUMS} FROM DailyUserSummary WHERE kind='search' GROUP BY m""")}
        last_day = rng["l"]
        synced = (_one("SELECT MAX(finishedAt) AS f FROM SearchSyncRun WHERE status='SUCCESS'").get("f") or "")[:10]
        months = []
        for m in _month_list(rng["f"][:7], last_day[:7]):
            # ครบเดือน = มีข้อมูลถึงสิ้นเดือน หรือมีการซิงก์สำเร็จหลังสิ้นเดือนแล้ว (log หยุดเขียนกลางเดือนก็ถือว่าประมวลผลครบ)
            complete = last_day >= _month_end(m) or synced > _month_end(m)
            months.append({"month": m, "total": _n(tot.get(m, {}).get("total")), "complete": complete,
                           "partialTo": None if complete else last_day, "startsFrom": rng["f"] if m == rng["f"][:7] and rng["f"][8:] != "01" else None})
        done = [x["month"] for x in months if x["complete"]]
        return {"months": months, "first": months[0]["month"], "last": months[-1]["month"], "dataTo": last_day,
                "dataFrom": rng["f"], "latestComplete": done[-1] if done else None}
    return _cached(("periods",), run)


def _resolve(frm, to):
    """เดือนเริ่ม-สิ้นสุด (YYYY-MM) -> (เดือน, วันเริ่ม, วันสิ้นสุด) ตรวจว่าอยู่ในช่วงที่มีข้อมูล"""
    p = periods()
    if not p["months"]:
        return None
    if frm == "all" or to == "all":
        frm, to = p["first"], p["last"]
    frm = frm or p["latestComplete"] or p["last"]
    to = to or frm
    for v in (frm, to):
        if not MONTH_RE.match(v):
            raise ValidationError({"month": "เดือนต้องเป็น YYYY-MM"})
    if frm > to:
        frm, to = to, frm
    frm, to = max(frm, p["first"]), min(to, p["last"])
    if frm > to:
        raise ValidationError({"month": f"ไม่มีข้อมูลช่วงนี้ (มีตั้งแต่ {p['first']} ถึง {p['last']})"})
    return frm, to, f"{frm}-01", _month_end(to)


def _kpis(f, t):
    s = _one(f"SELECT {SUMS} FROM DailyUserSummary WHERE kind='search' AND day BETWEEN ? AND ?", (f, t))
    users = _n(_one("SELECT COUNT(DISTINCT userKey) AS c FROM DailyUserSummary WHERE kind='search' AND day BETWEEN ? AND ?", (f, t)).get("c"))
    comps = _n(_one("SELECT COUNT(DISTINCT jid) AS c FROM DailyUserCompanySummary WHERE day BETWEEN ? AND ?", (f, t)).get("c"))
    c = counts(s)
    return {**c, "activeUsers": users, "uniqueCompanies": comps, "avgPerUser": round(c["total"] / users, 1) if users else None}


def _top_users(f, t, limit):
    rows = _rows(f"""SELECT u.userKey, MAX(u.identity) AS identity, {SUMS.replace('SUM(', 'SUM(u.')}, MAX(u.lastSearchedAt) AS lastActive,
            COALESCE(c.n, 0) AS companies
        FROM DailyUserSummary u
        LEFT JOIN (SELECT userKey, COUNT(DISTINCT jid) AS n FROM DailyUserCompanySummary WHERE day BETWEEN ? AND ? GROUP BY userKey) c
          ON c.userKey = u.userKey
        WHERE u.kind='search' AND u.day BETWEEN ? AND ? GROUP BY u.userKey ORDER BY total DESC, u.userKey LIMIT ?""", (f, t, f, t, limit))
    return [{**user_view(r), **counts(r), "companies": _n(r["companies"]), "lastActive": r["lastActive"]} for r in rows]


def _top_companies(f, t, limit):
    rows = _rows("""SELECT c.jid, (SELECT companyName FROM DailyCompanySummary x WHERE x.jid=c.jid AND x.day BETWEEN ? AND ? ORDER BY day DESC LIMIT 1) AS name,
            SUM(c.total) AS total, SUM(c.success) AS success, SUM(c.noResult) AS noResult, SUM(c.failed) AS failed,
            SUM(c.denied) AS denied, SUM(c.unknown) AS unknown, MIN(c.firstSearchedAt) AS firstSearched, MAX(c.lastSearchedAt) AS lastSearched,
            (SELECT COUNT(DISTINCT userKey) FROM DailyUserCompanySummary u WHERE u.jid=c.jid AND u.day BETWEEN ? AND ?) AS users
        FROM DailyCompanySummary c WHERE c.day BETWEEN ? AND ? GROUP BY c.jid ORDER BY total DESC, c.jid LIMIT ?""", (f, t, f, t, f, t, limit))
    return [{"jid": r["jid"], "name": r["name"] or r["jid"], **counts(r), "uniqueUsers": _n(r["users"]),
             "firstSearched": r["firstSearched"], "lastSearched": r["lastSearched"]} for r in rows]


def _series(f, t, months, p):
    """ต่อเดือน: ค้นหา / ผู้ใช้ / บริษัท / อัตราสำเร็จ (เดือนในช่วงที่ไม่มีการค้นหา = 0 จริง)"""
    a = {r["m"]: r for r in _rows(f"""SELECT substr(day,1,7) AS m, {SUMS}, COUNT(DISTINCT userKey) AS users FROM DailyUserSummary
        WHERE kind='search' AND day BETWEEN ? AND ? GROUP BY m""", (f, t))}
    b = {r["m"]: _n(r["c"]) for r in _rows("""SELECT substr(day,1,7) AS m, COUNT(DISTINCT jid) AS c FROM DailyUserCompanySummary
        WHERE day BETWEEN ? AND ? GROUP BY m""", (f, t))}
    info = {x["month"]: x for x in p["months"]}
    return [{"month": m, **counts(a.get(m, {})), "activeUsers": _n(a.get(m, {}).get("users")), "uniqueCompanies": b.get(m, 0),
             "complete": info.get(m, {}).get("complete", False), "partialTo": info.get(m, {}).get("partialTo")} for m in months]


def report(frm=None, to=None, top=10):
    """เดือนเดียว (frm=to) / ช่วงเดือน / ทั้งหมด (frm=to=None + all) -> KPI + กราฟ + อันดับ"""
    top = min(500, max(1, int(top or 10)))

    def run():
        r = _resolve(frm, to)
        if not r:
            return {"empty": True}
        fm, tm, f, t = r
        p = periods()
        months = _month_list(fm, tm)
        status = _one(f"SELECT {SUMS} FROM DailyUserSummary WHERE kind='search' AND day BETWEEN ? AND ?", (f, t))
        endpoints = _rows(f"SELECT category, MAX(kind) AS kind, {SUMS} FROM DailyCategorySummary WHERE day BETWEEN ? AND ? GROUP BY category ORDER BY total DESC", (f, t))
        incomplete = [x for x in _series(f, t, months, p) if not x["complete"]]
        return {
            "from": fm, "to": tm, "months": months, "days": {"from": f, "to": min(t, p["dataTo"])},
            "incomplete": [{"month": x["month"], "partialTo": x["partialTo"]} for x in incomplete],
            "kpis": _kpis(f, t),
            "previous": _prev_kpis(fm, tm, p),
            "series": _series(f, t, months, p),
            "status": {k: _n(status.get(k)) for k in ("success", "noResult", "failed", "denied", "unknown")},
            "endpoints": [{"category": e["category"], "label": cat_label(e["category"]), "kind": e["kind"], **counts(e)} for e in endpoints],
            "topUsers": _top_users(f, t, top),
            "topCompanies": _top_companies(f, t, top),
        }
    return _cached(("report", frm, to, top), run)


def _prev_kpis(fm, tm, p):
    """ช่วงก่อนหน้าที่ยาวเท่ากัน (เดือนเดียว = เดือนก่อน) · ไม่มีข้อมูล -> None"""
    n = len(_month_list(fm, tm))
    y, m = int(fm[:4]), int(fm[5:7])
    for _ in range(n):
        y, m = (y - 1, 12) if m == 1 else (y, m - 1)
    pf = f"{y:04d}-{m:02d}"
    pt_y, pt_m = int(fm[:4]), int(fm[5:7])
    pt_y, pt_m = (pt_y - 1, 12) if pt_m == 1 else (pt_y, pt_m - 1)
    pt = f"{pt_y:04d}-{pt_m:02d}"
    if not p["months"] or pt < p["first"]:
        return None
    k = _kpis(f"{max(pf, p['first'])}-01", _month_end(pt))
    return {"from": max(pf, p["first"]), "to": pt, **k}


def compare(months, top=5):
    """เทียบหลายเดือน: KPI ต่อเดือน + เปลี่ยนจากเดือนก่อนหน้าในรายการ (จำนวน / %) + อันดับต่อเดือน + รายวันต่อเดือน"""
    ms = sorted({m for m in (months or []) if MONTH_RE.match(m)})
    if len(ms) < 2:
        raise ValidationError({"months": "เลือกอย่างน้อย 2 เดือน"})
    if len(ms) > 12:
        raise ValidationError({"months": "เลือกได้ไม่เกิน 12 เดือน"})

    def run():
        p = periods()
        info = {x["month"]: x for x in p["months"]}
        missing = [m for m in ms if m not in info]
        if missing:
            raise ValidationError({"months": "ไม่มีข้อมูลเดือน " + ", ".join(missing)})
        out, prev = [], None
        for m in ms:
            f, t = f"{m}-01", _month_end(m)
            k = _kpis(f, t)
            daily = {r["day"]: _n(r["total"]) for r in _rows("SELECT day, SUM(total) AS total FROM DailyUserSummary WHERE kind='search' AND day BETWEEN ? AND ? GROUP BY day", (f, t))}
            last = int(info[m]["partialTo"][8:]) if info[m]["partialTo"] else int(t[8:])
            change = None
            if prev:
                change = {key: {"abs": round(k[key] - prev[key], 1) if k[key] is not None and prev[key] is not None else None,
                                "pct": _pct(k[key], prev[key]) if k[key] is not None and prev[key] is not None else None}
                          for key in ("total", "activeUsers", "uniqueCompanies", "successRate", "avgPerUser")}
            out.append({"month": m, "complete": info[m]["complete"], "partialTo": info[m]["partialTo"], "kpis": k, "change": change,
                        "daily": [daily.get(f"{m}-{d:02d}", 0) for d in range(1, last + 1)],
                        "topUsers": _top_users(f, t, top), "topCompanies": _top_companies(f, t, top)})
            prev = k
        return {"months": out}
    return _cached(("compare", tuple(ms), top), run)


def rank_users(frm=None, to=None, search="", sort="total", page=1, size=50):
    r = _resolve(frm, to)
    if not r:
        return {"rows": [], "totalRows": 0, "page": 1, "pageSize": size}
    _, _, f, t = r
    page, size = max(1, int(page or 1)), min(500, max(1, int(size or 50)))
    order = {"total": "total DESC", "companies": "companies DESC, total DESC", "failed": "failed DESC, total DESC",
             "last": "lastActive DESC", "success": "success DESC"}.get(sort, "total DESC")
    where, params = "", []
    if search and search.strip():
        where = "AND (u.userKey LIKE ? OR u.userLabel LIKE ?)"
        q = "%" + re.sub(r"[%_]", "", search.strip()) + "%"
        params = [q, q]
    base = f"""FROM DailyUserSummary u
        LEFT JOIN (SELECT userKey, COUNT(DISTINCT jid) AS n FROM DailyUserCompanySummary WHERE day BETWEEN ? AND ? GROUP BY userKey) c ON c.userKey=u.userKey
        WHERE u.kind='search' AND u.day BETWEEN ? AND ? {where} GROUP BY u.userKey"""
    bp = [f, t, f, t] + params
    total_rows = _n(_one(f"SELECT COUNT(*) AS c FROM (SELECT u.userKey {base})", bp).get("c"))
    rows = _rows(f"""SELECT u.userKey, MAX(u.identity) AS identity, {SUMS.replace('SUM(', 'SUM(u.')}, MAX(u.lastSearchedAt) AS lastActive,
        COALESCE(MAX(c.n), 0) AS companies {base} ORDER BY {order}, u.userKey LIMIT ? OFFSET ?""", bp + [size, (page - 1) * size])
    start = (page - 1) * size
    return {"page": page, "pageSize": size, "totalRows": total_rows,
            "rows": [{"rank": start + i + 1, **user_view(x), **counts(x), "companies": _n(x["companies"]), "lastActive": x["lastActive"]}
                     for i, x in enumerate(rows)]}


def rank_companies(frm=None, to=None, search="", sort="total", page=1, size=50):
    r = _resolve(frm, to)
    if not r:
        return {"rows": [], "totalRows": 0, "page": 1, "pageSize": size}
    _, _, f, t = r
    page, size = max(1, int(page or 1)), min(500, max(1, int(size or 50)))
    order = {"total": "total DESC", "users": "users DESC, total DESC", "last": "lastSearched DESC", "first": "firstSearched"}.get(sort, "total DESC")
    where, params = "", []
    if search and search.strip():
        q = "%" + re.sub(r"[%_]", "", search.strip()) + "%"
        where = "AND (c.jid LIKE ? OR c.companyName LIKE ?)"
        params = [q, q]
    base = f"""FROM DailyCompanySummary c
        LEFT JOIN (SELECT jid, COUNT(DISTINCT userKey) AS n FROM DailyUserCompanySummary WHERE day BETWEEN ? AND ? GROUP BY jid) u ON u.jid=c.jid
        WHERE c.day BETWEEN ? AND ? {where} GROUP BY c.jid"""
    bp = [f, t, f, t] + params
    total_rows = _n(_one(f"SELECT COUNT(*) AS c FROM (SELECT c.jid {base})", bp).get("c"))
    rows = _rows(f"""SELECT c.jid, MAX(c.companyName) AS name, {SUMS.replace('SUM(', 'SUM(c.')}, COALESCE(MAX(u.n), 0) AS users,
        MIN(c.firstSearchedAt) AS firstSearched, MAX(c.lastSearchedAt) AS lastSearched {base}
        ORDER BY {order}, c.jid LIMIT ? OFFSET ?""", bp + [size, (page - 1) * size])
    start = (page - 1) * size
    return {"page": page, "pageSize": size, "totalRows": total_rows,
            "rows": [{"rank": start + i + 1, "jid": x["jid"], "name": x["name"] or x["jid"], **counts(x), "uniqueUsers": _n(x["users"]),
                      "firstSearched": x["firstSearched"], "lastSearched": x["lastSearched"]} for i, x in enumerate(rows)]}


def company_detail(jid, frm=None, to=None):
    """บริษัท (JID): รายเดือนทั้งหมด + ผู้ใช้ที่ค้นหา (ในช่วง) + ชื่อที่เคยใช้ค้น"""
    if not re.fullmatch(r"[0-9A-Za-z-]{1,32}", jid or ""):
        raise ValidationError({"jid": "JID ไม่ถูกต้อง"})
    if not _one("SELECT jid FROM DailyCompanySummary WHERE jid=? LIMIT 1", (jid,)).get("jid"):
        return None
    r = _resolve(frm, to)
    _, _, f, t = r
    p = periods()
    monthly = {x["m"]: x for x in _rows(f"""SELECT substr(day,1,7) AS m, {SUMS} FROM DailyCompanySummary WHERE jid=? GROUP BY m""", (jid,))}
    musers = {x["m"]: _n(x["c"]) for x in _rows("SELECT substr(day,1,7) AS m, COUNT(DISTINCT userKey) AS c FROM DailyUserCompanySummary WHERE jid=? GROUP BY m", (jid,))}
    names = [x["companyName"] for x in _rows("""SELECT companyName, SUM(total) AS n FROM DailyCompanySummary WHERE jid=? AND companyName IS NOT NULL
        GROUP BY companyName ORDER BY n DESC LIMIT 5""", (jid,))]
    tot = _one(f"""SELECT {SUMS}, MIN(firstSearchedAt) AS firstSearched, MAX(lastSearchedAt) AS lastSearched FROM DailyCompanySummary
        WHERE jid=? AND day BETWEEN ? AND ?""", (jid, f, t))
    users = _rows("""SELECT u.userKey, MAX(s.identity) AS identity, SUM(u.total) AS total, MAX(u.lastSearchedAt) AS lastSearched
        FROM DailyUserCompanySummary u LEFT JOIN (SELECT userKey, MAX(identity) AS identity FROM DailyUserSummary GROUP BY userKey) s ON s.userKey=u.userKey
        WHERE u.jid=? AND u.day BETWEEN ? AND ? GROUP BY u.userKey ORDER BY total DESC LIMIT 50""", (jid, f, t))
    allm = [x["month"] for x in p["months"]]
    return {
        "jid": jid, "name": names[0] if names else jid, "names": names, "from": r[0], "to": r[1],
        "totals": {**counts(tot), "uniqueUsers": _n(_one("SELECT COUNT(DISTINCT userKey) AS c FROM DailyUserCompanySummary WHERE jid=? AND day BETWEEN ? AND ?", (jid, f, t)).get("c")), "firstSearched": tot.get("firstSearched"), "lastSearched": tot.get("lastSearched")},
        "monthly": [{"month": m, **counts(monthly.get(m, {})), "uniqueUsers": musers.get(m, 0)} for m in allm],
        "users": [{**user_view(u), "total": _n(u["total"]), "lastSearched": u["lastSearched"]} for u in users],
    }


def user_companies(key, frm=None, to=None, limit=20):
    r = _resolve(frm, to)
    if not r:
        return []
    _, _, f, t = r
    rows = _rows("""SELECT u.jid, SUM(u.total) AS total, MAX(u.lastSearchedAt) AS lastSearched,
            (SELECT companyName FROM DailyCompanySummary c WHERE c.jid=u.jid ORDER BY day DESC LIMIT 1) AS name
        FROM DailyUserCompanySummary u WHERE u.userKey=? AND u.day BETWEEN ? AND ? GROUP BY u.jid ORDER BY total DESC LIMIT ?""", (key, f, t, limit))
    return [{"jid": x["jid"], "name": x["name"] or x["jid"], "total": _n(x["total"]), "lastSearched": x["lastSearched"]} for x in rows]


def export_rank(kind, frm=None, to=None):
    if not _resolve(frm, to):
        return None, None
    if kind == "rank-users":
        rows, page = [], 1
        while True:
            res = rank_users(frm, to, page=page, size=500)
            rows += [[u["rank"], u["name"], u["email"] or "", u["total"], u["companies"], u["success"], u["noResult"], u["failed"],
                      u["denied"], u["lastActive"] or ""] for u in res["rows"]]
            if page * 500 >= res["totalRows"]:
                break
            page += 1
        r = _resolve(frm, to)
        return f"user-ranking_{r[0]}_{r[1]}.csv", to_csv(["Rank", "User", "Email", "Total searches", "Unique companies", "Success",
                                                           "No results", "Errors", "Denied", "Last active (UTC)"], rows)
    rows, page = [], 1
    while True:
        res = rank_companies(frm, to, page=page, size=500)
        rows += [[c["rank"], c["name"], c["jid"], c["total"], c["uniqueUsers"], c["success"], c["failed"], c["denied"],
                  c["firstSearched"] or "", c["lastSearched"] or ""] for c in res["rows"]]
        if page * 500 >= res["totalRows"]:
            break
        page += 1
    r = _resolve(frm, to)
    return f"company-ranking_{r[0]}_{r[1]}.csv", to_csv(["Rank", "Company", "JID", "Total searches", "Unique users", "Success", "Errors",
                                                          "Denied", "First searched (UTC)", "Last searched (UTC)"], rows)


# ---------------------------------------------------------------------
# สรุปประจำเดือน (MonthlySummary ที่ puller บันทึกไว้ถาวร) · เดือนที่ยังไม่มีบันทึก -> คำนวณสด (เช่น เดือนที่ค้นหา 0 ครั้ง)
# ---------------------------------------------------------------------


def _summary_row(month):
    r = _one("SELECT complete, builtAt, data FROM MonthlySummary WHERE month=?", (month,))
    if r.get("data"):
        return {**json.loads(r["data"]), "builtAt": r["builtAt"], "saved": True}
    f, t = f"{month}-01", _month_end(month)
    k = _kpis(f, t)
    return {"month": month, **{x: k[x] for x in ("total", "success", "noResult", "failed", "denied", "unknown", "activeUsers", "uniqueCompanies")},
            "topUsers": [{"userKey": u["userKey"], "identity": u["identity"], "total": u["total"], "success": u["success"],
                          "failed": u["failed"], "companies": u["companies"]} for u in _top_users(f, t, 10)],
            "topCompanies": [{"jid": c["jid"], "name": c["name"], "total": c["total"], "uniqueUsers": c["uniqueUsers"]} for c in _top_companies(f, t, 10)],
            "builtAt": None, "saved": False}


def _summary_view(d, info):
    c = counts(d)
    users = d["activeUsers"]
    return {"month": d["month"], "complete": info.get("complete", False), "partialTo": info.get("partialTo"), "builtAt": d["builtAt"],
            "saved": d["saved"], "kpis": {**c, "activeUsers": users, "uniqueCompanies": d["uniqueCompanies"],
                                          "avgPerUser": round(c["total"] / users, 1) if users else None},
            "topUsers": [{**user_view(u), "total": u["total"], "companies": u["companies"],
                          "successRate": round(u["success"] * 100 / u["total"], 1) if u["total"] else None} for u in d["topUsers"]],
            "topCompanies": [{**x, "name": x["name"] or x["jid"]} for x in d["topCompanies"]]}


def summaries():
    """ทุกเดือน (ใหม่ -> เก่า): ตัวเลขหลัก + อันดับ 1 ผู้ใช้ / บริษัท"""
    def run():
        p = periods()
        out = []
        for m in reversed(p["months"]):
            v = _summary_view(_summary_row(m["month"]), m)
            out.append({**{k: v[k] for k in ("month", "complete", "partialTo", "saved", "kpis")},
                        "topUser": v["topUsers"][0] if v["topUsers"] else None, "topCompany": v["topCompanies"][0] if v["topCompanies"] else None})
        return out
    return _cached(("summaries",), run)


def summary(month):
    """สรุปประจำเดือน 1 เดือน + ตัวเลขเดือนก่อน (เทียบ)"""
    if not MONTH_RE.match(month or ""):
        raise ValidationError({"month": "เดือนต้องเป็น YYYY-MM"})

    def run():
        p = periods()
        info = {x["month"]: x for x in p["months"]}
        if month not in info:
            return None
        v = _summary_view(_summary_row(month), info[month])
        ms = [x["month"] for x in p["months"]]
        i = ms.index(month)
        v["previous"] = _summary_view(_summary_row(ms[i - 1]), info[ms[i - 1]])["kpis"] | {"month": ms[i - 1]} if i else None
        v["prevMonth"], v["nextMonth"] = (ms[i - 1] if i else None), (ms[i + 1] if i + 1 < len(ms) else None)
        return v
    return _cached(("summary", month), run)


def export_summary(month):
    d = summary(month)
    if not d:
        return None, None
    k = d["kpis"]
    rows = [["สรุป", "", "การค้นหา", "", k["total"], ""], ["สรุป", "", "ผู้ใช้", "", k["activeUsers"], ""],
            ["สรุป", "", "บริษัท (ไม่ซ้ำ)", "", k["uniqueCompanies"], ""], ["สรุป", "", "อัตราสำเร็จ (%)", "", k["successRate"] if k["successRate"] is not None else "", ""]]
    rows += [["ผู้ใช้", i + 1, u["name"], u["email"] or "", u["total"], u["companies"]] for i, u in enumerate(d["topUsers"])]
    rows += [["บริษัท", i + 1, c["name"], c["jid"], c["total"], c["uniqueUsers"]] for i, c in enumerate(d["topCompanies"])]
    return f"search-summary_{month}.csv", to_csv(["Section", "Rank", "Name", "Email / JID", "Searches", "Companies / Users"], rows)
