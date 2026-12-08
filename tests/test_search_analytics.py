"""
tests/test_search_analytics.py - User Analytics (puller/search_analytics.py + backend/analytics_service.py)

ใช้ SQLite จริง (ไฟล์ชั่วคราว) + ไฟล์ log ชั่วคราว ไม่แตะระบบจริง
    parse / ถอด URL / จัดประเภท endpoint / สถานะ / ตัวตน / normalize / เวลาไทย
    ingest กันซ้ำ / สรุปวัน-เดือนรันซ้ำได้ / retention ไม่เปลี่ยนสถิติ / สรุปไม่ตรงไม่ลบ
    อ่านไฟล์ต่อจาก offset / rotate / truncate / sync ทั้งรอบ + กู้คืน / path นอก root
    (หน้าเว็บ / API / สิทธิ์ admin / ตั้งค่า / CSV: tests/test_backend.py test_user_analytics)
"""

import hashlib
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "start_push_log", "puller"))

try:
    import yaml  # noqa: F401  (config.py ของ puller ต้องใช้)
    import search_analytics as sa
except ImportError as e:  # pragma: no cover
    sa = None
    SKIP = str(e)
else:
    SKIP = ""

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36"


def line(ip="171.100.1.2", t="24/Nov/2026:04:28:37 +0000", uri=None, status=200, size=1378, extra="", method="GET"):
    uri = uri or "/api/company/search-juristicpersoninfo?q=GMM%20GRAMMY%20PUBLIC%20COMPANY%20LIMITED&jid=0107546000164"
    return f'{ip} - - [{t}] "{method} {uri} HTTP/1.1" {status} {size} "https://intellex.thaiquest.com/find?q=x" "{UA}"{extra}'


def ev(**kw):
    ln = line(**kw)
    return sa.to_event(sa.parse_line(ln), sa.DEFAULT_RULES, "test", hashlib.sha1(ln.encode()).hexdigest())


@unittest.skipIf(sa is None, f"ไม่มีไลบรารี: {SKIP}")
class Parse(unittest.TestCase):
    def test_parse_and_decode(self):
        r = sa.parse_line(line())
        self.assertEqual(r["ip"], "171.100.1.2")
        self.assertEqual(r["time"], datetime(2026, 11, 24, 4, 28, 37, tzinfo=timezone.utc))
        self.assertEqual(r["path"], "/api/company/search-juristicpersoninfo")
        self.assertEqual(r["params"]["q"], ["GMM GRAMMY PUBLIC COMPANY LIMITED"])
        self.assertEqual((r["status"], r["size"]), (200, 1378))
        self.assertIsNone(sa.parse_line("garbage"))
        th = sa.parse_line(line(uri="/api/people/search-personinfo?q=%E0%B8%AA%E0%B8%A1%E0%B8%8A%E0%B8%B2%E0%B8%A2"))
        self.assertEqual(th["params"]["q"], ["สมชาย"])

    def test_only_search_endpoints(self):
        self.assertIsNone(ev(uri="/api/user/quota"))
        self.assertIsNone(ev(uri="/find?q=abc&_rsc=1"))
        e = ev()
        self.assertEqual((e["category"], e["kind"], e["jid"]), ("company", "search", "0107546000164"))
        s = ev(uri="/api/people/search-suggest?name=%E0%B8%AA%E0%B8%A1")
        self.assertEqual((s["kind"], s["originalQuery"]), ("suggest", "สม"))

    def test_status(self):
        self.assertEqual(ev(status=200)["searchStatus"], "SUCCESS")
        self.assertEqual(ev(status=304)["searchStatus"], "SUCCESS")
        self.assertEqual(ev(status=500)["searchStatus"], "ERROR")
        self.assertEqual(ev(status=403)["searchStatus"], "DENIED")
        self.assertEqual(ev(status=404)["searchStatus"], "ERROR")
        self.assertEqual(ev(extra=" results=0")["searchStatus"], "NO_RESULT")
        self.assertEqual(ev(extra=" results=12")["resultCount"], 12)

    def test_identity(self):
        a = ev()
        self.assertEqual((a["userKey"], a["identity"]), ("ip:171.100.1.2", "ESTIMATED_IP"))
        b = ev(extra=" user=alice@thaiquest.com")
        self.assertEqual((b["userKey"], b["identity"]), ("user:alice@thaiquest.com", "VERIFIED"))

    def test_normalize(self):
        self.assertEqual(sa.normalize_keyword("  GMM   Grammy "), "gmm grammy")
        self.assertEqual(sa.display_keyword("  GMM   Grammy "), "GMM Grammy")
        self.assertNotEqual(sa.normalize_keyword("ปตท"), sa.normalize_keyword("ปตท."))
        self.assertIsNone(sa.normalize_keyword("   "))

    def test_thai_day(self):
        self.assertEqual(sa.local_day(datetime(2026, 11, 23, 18, 0, tzinfo=timezone.utc)), "2026-11-24")
        self.assertEqual(sa.local_day(datetime(2026, 11, 23, 16, 59, 59, tzinfo=timezone.utc)), "2026-11-23")
        self.assertEqual(ev(t="23/Nov/2026:18:30:00 +0000")["day"], "2026-11-24")


def seed_events():
    return [
        ev(t="01/Oct/2026:03:00:00 +0000"),
        ev(t="01/Oct/2026:03:05:00 +0000", status=500),
        ev(t="01/Oct/2026:04:00:00 +0000", ip="10.0.0.9", uri="/api/people/search-personinfo?q=%E0%B8%AA%E0%B8%A1%E0%B8%8A%E0%B8%B2%E0%B8%A2"),
        ev(t="01/Oct/2026:04:00:01 +0000", ip="10.0.0.9", uri="/api/people/search-suggest?name=%E0%B8%AA"),
        ev(t="02/Oct/2026:05:00:00 +0000", status=403),
        ev(t="15/Nov/2026:05:00:00 +0000", ip="10.0.0.9"),
    ]


def aggregate_all(db):
    days = sa.dirty_days(db)
    for d in days:
        sa.aggregate_day(db, d)
    for m in sorted({d[:7] for d in days}):
        sa.aggregate_month(db, m)
    return days


def snapshot(db):
    q = lambda s: [tuple(r) for r in db.execute(s)]  # noqa: E731
    return {
        "du": q("SELECT day,userKey,kind,total,success,failed,denied,uniqueKeywords FROM DailyUserSummary ORDER BY 1,2,3"),
        "duk": q("SELECT day,userKey,category,normalizedKeyword,total FROM DailyUserKeywordSummary ORDER BY 1,2,3,4"),
        "dk": q("SELECT day,category,normalizedKeyword,total,uniqueUsers FROM DailyKeywordSummary ORDER BY 1,2,3"),
        "dc": q("SELECT day,category,total,uniqueUsers FROM DailyCategorySummary ORDER BY 1,2"),
        "mu": q("SELECT month,userKey,kind,total,activeDays FROM MonthlyUserSummary ORDER BY 1,2,3"),
        "mk": q("SELECT month,category,normalizedKeyword,total,uniqueUsers FROM MonthlyKeywordSummary ORDER BY 1,2,3"),
        "dco": q("SELECT day,jid,companyName,total,success,failed,uniqueUsers,firstSearchedAt,lastSearchedAt FROM DailyCompanySummary ORDER BY 1,2"),
        "duco": q("SELECT day,userKey,jid,total FROM DailyUserCompanySummary ORDER BY 1,2,3"),
    }


@unittest.skipIf(sa is None, f"ไม่มีไลบรารี: {SKIP}")
class Store(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.db = sa.connect(os.path.join(self.tmp, "a.db"))

    def tearDown(self):
        self.db.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_no_duplicates(self):
        self.assertEqual(sa.insert_events(self.db, seed_events()), 6)
        self.assertEqual(sa.insert_events(self.db, seed_events()), 0)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM SearchEvent").fetchone()[0], 6)

    def test_aggregate_correct_and_rerunnable(self):
        sa.insert_events(self.db, seed_events())
        aggregate_all(self.db)
        s1 = snapshot(self.db)
        oct1 = [(u, k, t, ok, f) for d, u, k, t, ok, f, _, _ in s1["du"] if d == "2026-10-01"]
        self.assertEqual(oct1, [("ip:10.0.0.9", "search", 1, 1, 0), ("ip:10.0.0.9", "suggest", 1, 1, 0),
                                ("ip:171.100.1.2", "search", 2, 1, 1)])
        mu = [r for r in s1["mu"] if r[0] == "2026-10" and r[1] == "ip:171.100.1.2"][0]
        self.assertEqual((mu[3], mu[4]), (3, 2))
        self.assertFalse(any(r[2].endswith("_suggest") for r in s1["duk"]))      # autocomplete ไม่เป็นคำค้น
        mk = [r for r in s1["mk"] if r[0] == "2026-10" and r[1] == "company"][0]
        self.assertEqual((mk[3], mk[4]), (3, 1))
        sa.mark_dirty(self.db, ["2026-10-01", "2026-10-02", "2026-11-15"])
        aggregate_all(self.db)
        self.assertEqual(snapshot(self.db), s1)

    def test_group_parallel_calls_into_one_search(self):
        """หน้า /find ยิง API 4 หมวดพร้อมกันด้วยคำเดียว = การค้นหา 1 ครั้ง · สถานะรวม = แย่สุด · รายหมวดยังนับต่อ call"""
        q = "q=PTT"
        evs = [ev(t="24/Nov/2026:04:37:59 +0000", uri=f"/api/news/search?{q}&page=1"),
               ev(t="24/Nov/2026:04:37:59 +0000", uri=f"/api/procurement/search?{q}&page=1", status=500),
               ev(t="24/Nov/2026:04:38:00 +0000", uri=f"/api/people/search-personinfo?{q}"),
               ev(t="24/Nov/2026:04:38:00 +0000", uri=f"/api/company/search-juristicpersoninfo?{q}"),
               ev(t="24/Nov/2026:04:38:00 +0000", uri="/api/company/search-suggest?q=PT"),
               ev(t="24/Nov/2026:04:39:30 +0000", uri=f"/api/company/search-juristicpersoninfo?{q}")]  # อีกครั้ง (เกิน 10 วิ)
        self.assertEqual(sa.insert_events(self.db, evs[:3]), 3)
        self.assertEqual(sa.insert_events(self.db, evs[3:]), 3)        # รอบต่อมา (ต่อ action เดิมจาก DB)
        aggregate_all(self.db)
        du = {r[0]: r[1:] for r in self.db.execute(
            "SELECT kind, total, success, failed FROM DailyUserSummary WHERE day='2026-11-24'")}
        self.assertEqual(du["search"], (2, 1, 1))                       # 2 การค้นหา: ครั้งแรก error (procurement 500)
        self.assertEqual(du["suggest"], (1, 1, 0))
        cats = dict(self.db.execute("SELECT category, total FROM DailyCategorySummary WHERE day='2026-11-24'").fetchall())
        self.assertEqual(cats, {"company": 2, "company_suggest": 1, "news": 1, "person": 1, "procurement": 1})
        kw = self.db.execute("SELECT category, total FROM DailyKeywordSummary WHERE day='2026-11-24' ORDER BY category").fetchall()
        self.assertEqual(kw, [("company", 1), ("company+news+person+procurement", 1)])

    def test_company_summary(self):
        """บริษัท (JID): การค้นหา 1 ครั้ง (หลาย API) ที่มี jid ใน call ใดก็ได้ = บริษัทนั้น 1 ครั้ง · ผู้ใช้ไม่ซ้ำต่อบริษัท"""
        gmm = "/api/company/search-juristicpersoninfo?q=GMM&jid=0107546000164"
        evs = [ev(t="10/Oct/2026:03:00:00 +0000", uri="/api/news/search?q=GMM"),           # call แรกของ action ไม่มี jid
               ev(t="10/Oct/2026:03:00:01 +0000", uri=gmm),                                  # call ที่ 2 มี jid -> action นี้ = GMM
               ev(t="10/Oct/2026:05:00:00 +0000", ip="10.0.0.9", uri=gmm, status=500),
               ev(t="10/Oct/2026:06:00:00 +0000", uri=gmm),
               ev(t="10/Oct/2026:07:00:00 +0000", uri="/api/people/search-personinfo?q=x")]  # ไม่มี jid -> ไม่นับบริษัท
        sa.insert_events(self.db, evs)
        aggregate_all(self.db)
        dco = self.db.execute("SELECT jid, companyName, total, success, failed, uniqueUsers FROM DailyCompanySummary").fetchall()
        self.assertEqual(dco, [("0107546000164", "GMM", 3, 2, 1, 2)])
        duco = dict(self.db.execute("SELECT userKey, total FROM DailyUserCompanySummary").fetchall())
        self.assertEqual(duco, {"ip:171.100.1.2": 2, "ip:10.0.0.9": 1})

    def test_action_jid_migration(self):
        """DB เดิม (ยังไม่มี actionJid) -> เปิดใหม่: เติม actionJid จาก raw + สรุปวันใหม่ -> มีสถิติบริษัท"""
        sa.insert_events(self.db, seed_events())
        aggregate_all(self.db)
        want = snapshot(self.db)
        self.db.execute("DROP INDEX IF EXISTS SearchEvent_actionJid")
        self.db.execute("ALTER TABLE SearchEvent DROP COLUMN actionJid")
        self.db.execute("DELETE FROM DailyCompanySummary")
        self.db.execute("DELETE FROM DailyUserCompanySummary")
        self.db.commit()
        self.db.close()
        self.db = sa.connect(os.path.join(self.tmp, "a.db"))
        self.assertTrue(sa.dirty_days(self.db))
        aggregate_all(self.db)
        self.assertEqual(snapshot(self.db), want)
        self.assertTrue(want["dco"])

    def test_month_summary_saved(self):
        """สรุปประจำเดือน: บันทึกถาวร · เดือนปัจจุบัน = ยังไม่ครบ -> ครบเมื่อผ่านเดือน · ลบ raw แล้วสรุปเดิมอยู่"""
        sa.insert_events(self.db, seed_events())
        aggregate_all(self.db)
        self.assertEqual(sa.summarize_months(self.db, "2026-11-20"), 2)
        rows = {m: (c, json.loads(d)) for m, c, d in self.db.execute("SELECT month, complete, data FROM MonthlySummary")}
        self.assertEqual(rows["2026-10"][0], 1)
        self.assertEqual(rows["2026-11"][0], 0)
        oct_ = rows["2026-10"][1]
        self.assertEqual((oct_["total"], oct_["activeUsers"], oct_["uniqueCompanies"]), (4, 2, 1))
        self.assertEqual(oct_["topUsers"][0], {"userKey": "ip:171.100.1.2", "identity": "ESTIMATED_IP", "total": 3, "success": 1, "failed": 1, "companies": 1})
        self.assertEqual(oct_["topCompanies"][0]["jid"], "0107546000164")
        self.assertEqual(sa.summarize_months(self.db, "2026-11-25"), 0)            # ไม่มีอะไรเปลี่ยน -> ไม่สร้างซ้ำ
        self.assertEqual(sa.summarize_months(self.db, "2026-12-01"), 1)            # พ.ย. ผ่านไปแล้ว -> บันทึกเป็นครบเดือน
        self.assertEqual(self.db.execute("SELECT complete FROM MonthlySummary WHERE month='2026-11'").fetchone()[0], 1)
        sa.delete_old_raw(self.db, "2026-12-31")
        self.assertEqual(json.loads(self.db.execute("SELECT data FROM MonthlySummary WHERE month='2026-10'").fetchone()[0]), oct_)

    def test_retention_keeps_summaries(self):
        sa.insert_events(self.db, seed_events())
        aggregate_all(self.db)
        before = snapshot(self.db)
        sa.insert_events(self.db, [ev(t="03/Oct/2026:05:00:00 +0000", ip="10.9.9.9")])   # ยังไม่ได้สรุป
        days, _ = sa.delete_old_raw(self.db, "2026-11-01")
        self.assertEqual(days, 2)
        left = [r[0] for r in self.db.execute("SELECT DISTINCT day FROM SearchEvent ORDER BY day")]
        self.assertEqual(left, ["2026-10-03", "2026-11-15"])
        after = snapshot(self.db)
        self.assertEqual([r for r in after["du"] if r[0] < "2026-10-03"], [r for r in before["du"] if r[0] < "2026-10-03"])
        aggregate_all(self.db)                                   # เดือน ต.ค. สรุปใหม่ได้โดยไม่มี raw ของ 1-2 ต.ค.
        old_co = [r for r in before["dco"] if r[0] < "2026-10-03"]
        self.assertTrue(old_co)
        self.assertEqual([r for r in snapshot(self.db)["dco"] if r[0] < "2026-10-03"], old_co)   # สถิติบริษัทไม่หายเมื่อลบ raw
        mu = [r for r in snapshot(self.db)["mu"] if r[0] == "2026-10" and r[1] == "ip:171.100.1.2"][0]
        self.assertEqual(mu[3], 3)
        self.assertIn("2026-10-01", sa.finalized_days(self.db))

    def test_mismatch_not_deleted(self):
        sa.insert_events(self.db, seed_events())
        self.db.execute("""CREATE TRIGGER bad AFTER INSERT ON DailyCategorySummary BEGIN
            UPDATE DailyCategorySummary SET total = total + 1 WHERE day = NEW.day AND category = NEW.category; END""")
        with self.assertRaises(ValueError):
            sa.aggregate_day(self.db, "2026-10-01")
        self.assertEqual(sa.delete_old_raw(self.db, "2026-12-01")[1], 0)


@unittest.skipIf(sa is None, f"ไม่มีไลบรารี: {SKIP}")
class Reader(unittest.TestCase):
    def collect(self, path, cp):
        notes, lines, last = [], [], cp
        for ls, inode, end in sa.read_increment(path, cp, 2, notes):
            lines += ls
            last = {"inode": inode, "offset": end}
        return lines, last, notes

    def test_offset_rotate_truncate(self):
        d = tempfile.mkdtemp()
        try:
            f = os.path.join(d, "access.log")
            with open(f, "w") as fh:
                fh.write("a\nb\nc\npart")
            lines, cp, _ = self.collect(f, None)
            self.assertEqual(lines, ["a", "b", "c"])
            with open(f, "a") as fh:
                fh.write("ial\nd\n")
            lines, cp, _ = self.collect(f, cp)
            self.assertEqual(lines, ["partial", "d"])
            with open(f, "w") as fh:                                  # truncate (inode เดิม)
                fh.write("x\n")
            lines, cp, _ = self.collect(f, cp)
            self.assertEqual(lines, ["x"])
            with open(f, "a") as fh:
                fh.write("y\n")
            os.rename(f, f + ".1")                                    # rotate
            with open(f, "w") as fh:
                fh.write("z\n")
            lines, cp, _ = self.collect(f, cp)
            self.assertEqual(lines, ["y", "z"])
            lines, cp, _ = self.collect(f, cp)
            self.assertEqual(lines, [])
            _, _, notes = self.collect(os.path.join(d, "none.log"), None)
            self.assertEqual(notes[0][0], "warn")
        finally:
            shutil.rmtree(d, ignore_errors=True)


@unittest.skipIf(sa is None, f"ไม่มีไลบรารี: {SKIP}")
class SyncRound(unittest.TestCase):
    """sync() ทั้งรอบ: อ่านไฟล์จริงผ่าน path ของเครื่อง -> สถิติ · อ่านซ้ำไม่นับซ้ำ · ต่อท้ายไฟล์ -> เพิ่มเฉพาะใหม่"""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.host = os.path.join(self.tmp, "host")
        os.makedirs(os.path.join(self.host, "saknarin", "log"))
        self.old = (sa.HOST_ROOT, sa.MOUNT_ROOT)
        sa.HOST_ROOT, sa.MOUNT_ROOT = "/home", self.host
        self.file = os.path.join(self.host, "saknarin", "log", "intellex_access.log")
        self.cfg = {"search_analytics": {"retention_days": 30,
                                         "sources": [{"name": "intellex", "path": "/home/saknarin/log/intellex_access.log"}]}}
        self.db = sa.connect(os.path.join(self.tmp, "a.db"))

    def tearDown(self):
        sa.HOST_ROOT, sa.MOUNT_ROOT = self.old
        self.db.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def run_sync(self):
        return sa.sync("test", config=self.cfg, db=self.db, today="2026-11-24", log=lambda *_: None)

    def test_full_round(self):
        with open(self.file, "w") as f:
            f.write("\n".join([line(), line(uri="/api/user/quota"), line(status=500, t="24/Nov/2026:04:29:00 +0000"),
                               line(t="01/Jan/2026:01:00:00 +0000"), "garbage"]) + "\n")
        r = self.run_sync()
        self.assertEqual((r["status"], r["added"]), ("SUCCESS", 3))
        # มกราคมเก่ากว่า 30 วัน -> raw ถูกลบ แต่สถิติยังอยู่
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM SearchEvent").fetchone()[0], 2)
        self.assertEqual(self.db.execute("SELECT SUM(total) FROM MonthlyUserSummary WHERE month='2026-01'").fetchone()[0], 1)
        self.assertEqual(self.run_sync()["added"], 0)                     # อ่านซ้ำ: ไม่มีอะไรใหม่
        with open(self.file, "a") as f:
            f.write(line(ip="1.1.1.1", t="24/Nov/2026:05:00:00 +0000") + "\n")
        self.assertEqual(self.run_sync()["added"], 1)
        tot = self.db.execute("SELECT SUM(total) FROM DailyCategorySummary WHERE day='2026-11-24'").fetchone()[0]
        self.assertEqual(tot, 3)
        # ไฟล์ถูกคัดลอกมาใหม่ทั้งไฟล์ (inode ใหม่) -> ไม่นับซ้ำ และ มกราคม (ลบ raw แล้ว) ไม่ถูกนับเพิ่ม
        tmp = self.file + ".new"
        shutil.copy(self.file, tmp)
        os.replace(tmp, self.file)
        self.assertEqual(self.run_sync()["added"], 0)
        self.assertEqual(self.db.execute("SELECT SUM(total) FROM MonthlyUserSummary WHERE month='2026-01'").fetchone()[0], 1)
        run = self.db.execute("SELECT status FROM SearchSyncRun ORDER BY id DESC LIMIT 1").fetchone()[0]
        self.assertEqual(run, "SUCCESS")

    def test_outside_root_and_missing(self):
        self.cfg["search_analytics"]["sources"] = [{"name": "x", "path": "/etc/passwd"},
                                                    {"name": "y", "path": "/home/saknarin/log/none.log"}]
        r = self.run_sync()
        self.assertEqual(r["status"], "SUCCESS")
        msg = " ".join(m for _, m in r["notes"])
        self.assertIn("นอกโฟลเดอร์", msg)
        self.assertIn("ไม่พบไฟล์", msg)
        self.assertIsNone(sa.host_to_container("/home/../etc/passwd"))



class FakeSSH:
    """แทน ssh_client: อ่านไฟล์ในเครื่องเหมือนอ่านผ่าน SSH (remote_stat / tail -c + head -c / ls)"""

    def __init__(self, root):
        self.root, self.calls = root, 0

    def _p(self, path):
        return os.path.join(self.root, path.lstrip("/"))

    def remote_stat(self, target, path):
        return os.path.getsize(self._p(path))

    def run_ssh_bytes(self, target, cmd):
        self.calls += 1
        import re as _re
        m = _re.match(r"tail -c \+(\d+) -- '([^']+)' \| head -c (\d+)$", cmd)
        with open(self._p(m.group(2)), "rb") as f:
            f.seek(int(m.group(1)) - 1)
            return f.read(int(m.group(3)))

    def list_remote_files(self, target, pattern):
        import glob
        return sorted("/" + os.path.relpath(p, self.root) for p in glob.glob(self._p(pattern)))


@unittest.skipIf(sa is None, f"ไม่มีไลบรารี: {SKIP}")
class TargetLog(unittest.TestCase):
    """access log บนเครื่องเป้าหมาย (แท็บ Log ของเครื่อง ติ๊ก analytics) อ่านผ่าน SSH ต่อจาก offset"""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        os.makedirs(os.path.join(self.tmp, "remote", "var", "log", "nginx"))
        self.file = os.path.join(self.tmp, "remote", "var", "log", "nginx", "access.log")
        self.fake = FakeSSH(os.path.join(self.tmp, "remote"))
        self.old = sa._ssh
        sa._ssh = lambda: self.fake
        self.db = sa.connect(os.path.join(self.tmp, "a.db"))
        self.cfg = {"targets": [
            {"name": "web1", "host": "10.0.0.5", "logs": [
                {"name": "nginx", "path": "/var/log/nginx/access.log", "type": "access", "analytics": True},
                {"name": "app", "path": "/var/log/app.log", "type": "application"}]},
            {"name": "win", "type": "winrm", "host": "10.0.0.6", "logs": [{"name": "x", "path": "/x", "analytics": True}]},
            {"name": "off", "host": "10.0.0.7", "paused": True, "logs": [{"name": "n", "path": "/y", "analytics": True}]},
        ]}

    def tearDown(self):
        sa._ssh = self.old
        self.db.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def run_sync(self):
        return sa.sync("test", config=self.cfg, db=self.db, today="2026-11-24", log=lambda *_: None)

    def test_sources_and_incremental(self):
        self.assertEqual([(t["name"], l["name"]) for t, l in sa.ssh_sources(self.cfg)], [("web1", "nginx")])
        with open(self.file, "w") as f:
            f.write(line() + "\n" + line(uri="/api/user/quota") + "\n" + line(ip="2.2.2.2", t="24/Nov/2026:05:00:00 +0000") + "\npart")
        r = self.run_sync()
        self.assertEqual((r["status"], r["added"]), ("SUCCESS", 2))
        self.assertEqual(self.db.execute("SELECT source FROM SearchEvent LIMIT 1").fetchone()[0], "web1/nginx")
        with open(self.file, "a") as f:                              # บรรทัดค้างเขียนต่อจนจบ + บรรทัดใหม่
            f.write("ial\n" + line(ip="3.3.3.3", t="24/Nov/2026:06:00:00 +0000") + "\n")
        self.assertEqual(self.run_sync()["added"], 1)
        with open(self.file, "w") as f:                              # rotate (ไฟล์เล็กลง) -> เริ่มใหม่ บรรทัดเดิมไม่นับซ้ำ
            f.write(line(ip="4.4.4.4", t="24/Nov/2026:07:00:00 +0000") + "\n")
        r = self.run_sync()
        self.assertEqual(r["added"], 1)
        self.assertTrue(any("เล็กลง" in m for _, m in r["notes"]))

    def test_chunked_read(self):
        with open(self.file, "w") as f:
            f.write("".join(line(ip=f"9.9.9.{i}", t=f"24/Nov/2026:04:{i:02d}:00 +0000") + "\n" for i in range(30)))
        notes, lines = [], []
        for ls, _, end in sa.read_remote_increment({"name": "web1"}, "/var/log/nginx/access.log", None, notes, chunk=300, ssh=self.fake):
            lines += ls
        self.assertEqual(len(lines), 30)
        self.assertEqual(end, os.path.getsize(self.file))
        self.assertGreater(self.fake.calls, 5)

    def test_ssh_error_does_not_fail_round(self):
        self.cfg["targets"][0]["logs"][0]["path"] = "/var/log/nginx/none.log"
        r = self.run_sync()
        self.assertEqual(r["status"], "SUCCESS")
        self.assertTrue(any("web1/nginx" in m for _, m in r["notes"]))

if __name__ == "__main__":
    unittest.main()
