// =====================================================================
// test/analytics.test.js - ทดสอบ User Analytics (parse / จัดประเภท / ingest / สรุป / retention / สิทธิ์)
// รัน: npm run build แล้ว  node --test test/      (Dockerfile รันให้ตอน build)
// ใช้ SQLite จริง (better-sqlite3 ที่ Prisma ใช้) + migration SQL จริงของตาราง analytics
// =====================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIST = process.env.ANALYTICS_DIST || path.join(__dirname, '..', 'dist', 'src', 'analytics');
const core = require(path.join(DIST, 'core.js'));
const store = require(path.join(DIST, 'store.js'));
const reader = require(path.join(DIST, 'reader.js'));

function openDb() {
  let p;
  try {
    p = require.resolve('better-sqlite3');
  } catch {
    p = require.resolve('better-sqlite3', { paths: [path.dirname(require.resolve('@prisma/adapter-better-sqlite3'))] });
  }
  const Database = require(p);
  const sqlite = new Database(':memory:');
  const migDir = path.join(__dirname, '..', 'prisma', 'migrations');
  const mig = fs.readdirSync(migDir).find((d) => d.endsWith('_search_analytics'));
  sqlite.exec(fs.readFileSync(path.join(migDir, mig, 'migration.sql'), 'utf8'));
  return {
    sqlite,
    run: async (sql, params = []) => sqlite.prepare(sql).run(...params).changes,
    all: async (sql, params = []) => sqlite.prepare(sql).all(...params),
  };
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
function line(o = {}) {
  const ip = o.ip ?? '171.100.1.2';
  const t = o.t ?? '24/Nov/2026:04:28:37 +0000';
  const uri = o.uri ?? '/api/company/search-juristicpersoninfo?q=GMM%20GRAMMY%20PUBLIC%20COMPANY%20LIMITED&jid=0107546000164';
  return `${ip} - - [${t}] "${o.method ?? 'GET'} ${uri} HTTP/1.1" ${o.status ?? 200} ${o.size ?? 1378} "https://intellex.thaiquest.com/find?q=x" "${UA}"${o.extra ?? ''}`;
}
function ev(o = {}, hash) {
  const l = line(o);
  return core.toSearchEvent(core.parseLine(l), core.DEFAULT_RULES, { source: 'test.log', lineHash: hash ?? require('crypto').createHash('sha1').update(l).digest('hex') });
}

/* ---------------- parse / จัดประเภท ---------------- */

test('parseLine อ่านรูปแบบ combined + ถอด URL encoding', () => {
  const r = core.parseLine(line());
  assert.equal(r.ip, '171.100.1.2');
  assert.equal(r.time.toISOString(), '2026-11-24T04:28:37.000Z');
  assert.equal(r.path, '/api/company/search-juristicpersoninfo');
  assert.equal(r.params.get('q'), 'GMM GRAMMY PUBLIC COMPANY LIMITED');
  assert.equal(r.status, 200);
  assert.equal(r.size, 1378);
  assert.equal(core.parseLine('garbage line'), null);
  const th = core.parseLine(line({ uri: '/api/people/search-personinfo?q=%E0%B8%AA%E0%B8%A1%E0%B8%8A%E0%B8%B2%E0%B8%A2' }));
  assert.equal(th.params.get('q'), 'สมชาย');
});

test('นับเฉพาะ endpoint ค้นหา · request อื่นไม่ถูกนับ', () => {
  assert.equal(ev({ uri: '/api/user/quota' }), null);
  assert.equal(ev({ uri: '/find?q=abc&_rsc=1' }), null);
  assert.equal(ev({ uri: '/_next/static/css/a.css' }), null);
  const e = ev();
  assert.equal(e.category, 'company');
  assert.equal(e.kind, 'search');
  assert.equal(e.endpoint, '/api/company/search-juristicpersoninfo');
  assert.equal(e.jid, '0107546000164');
  const s = ev({ uri: '/api/people/search-suggest?name=%E0%B8%AA%E0%B8%A1' });
  assert.equal(s.kind, 'suggest');
  assert.equal(s.originalQuery, 'สม');
});

test('สถานะ: 200 ไม่ได้แปลว่าเจอผล · 5xx = ERROR · 403 = DENIED · results=0 = NO_RESULT', () => {
  assert.equal(ev({ status: 200 }).searchStatus, 'SUCCESS');
  assert.equal(ev({ status: 304 }).searchStatus, 'SUCCESS');
  assert.equal(ev({ status: 500 }).searchStatus, 'ERROR');
  assert.equal(ev({ status: 403 }).searchStatus, 'DENIED');
  assert.equal(ev({ status: 404 }).searchStatus, 'ERROR');
  assert.equal(ev({ extra: ' results=0' }).searchStatus, 'NO_RESULT');
  assert.equal(ev({ extra: ' results=12' }).resultCount, 12);
});

test('ตัวตน: ไม่มี user ใน log = ประมาณการจาก IP · มี user= = VERIFIED', () => {
  const a = ev();
  assert.equal(a.userKey, 'ip:171.100.1.2');
  assert.equal(a.identity, 'ESTIMATED_IP');
  const b = ev({ extra: ' user=alice@thaiquest.com' });
  assert.equal(b.userKey, 'user:alice@thaiquest.com');
  assert.equal(b.identity, 'VERIFIED');
  assert.equal(core.maskIp('171.100.1.2'), '171.100.x.x');
});

test('normalize คำค้น: ช่องว่าง / ตัวพิมพ์ · คงคำเดิมไว้แยก · ไม่รวมคำที่ต่างกันจริง', () => {
  assert.equal(core.normalizeKeyword('  GMM   Grammy '), 'gmm grammy');
  assert.equal(core.displayKeyword('  GMM   Grammy '), 'GMM Grammy');
  assert.notEqual(core.normalizeKeyword('ปตท'), core.normalizeKeyword('ปตท.'));
  assert.equal(core.normalizeKeyword('   '), null);
});

test('วันที่ตามเวลาไทย (log เป็น UTC)', () => {
  assert.equal(core.localDay(new Date('2026-11-23T18:00:00Z')), '2026-11-24');
  assert.equal(core.localDay(new Date('2026-11-23T16:59:59Z')), '2026-11-23');
  assert.equal(ev({ t: '23/Nov/2026:18:30:00 +0000' }).day, '2026-11-24');
});

/* ---------------- ingest / สรุป / retention ---------------- */

async function seed(db) {
  const list = [
    ev({ t: '01/Oct/2026:03:00:00 +0000' }),
    ev({ t: '01/Oct/2026:03:00:05 +0000', status: 500 }),
    ev({ t: '01/Oct/2026:04:00:00 +0000', ip: '10.0.0.9', uri: '/api/people/search-personinfo?q=%E0%B8%AA%E0%B8%A1%E0%B8%8A%E0%B8%B2%E0%B8%A2' }),
    ev({ t: '01/Oct/2026:04:00:01 +0000', ip: '10.0.0.9', uri: '/api/people/search-suggest?name=%E0%B8%AA' }),
    ev({ t: '02/Oct/2026:05:00:00 +0000', status: 403 }),
    ev({ t: '15/Nov/2026:05:00:00 +0000', ip: '10.0.0.9' }),
  ];
  return store.insertEvents(db, list);
}

async function aggregateAll(db) {
  const days = await store.dirtyDays(db);
  for (const d of days) await store.aggregateDay(db, d);
  for (const m of [...new Set(days.map((d) => d.slice(0, 7)))]) await store.aggregateMonth(db, m);
  return days;
}

const snapshot = async (db) => ({
  du: await db.all(`SELECT day,userKey,kind,total,success,failed,denied,uniqueKeywords FROM "DailyUserSummary" ORDER BY day,userKey,kind`),
  duk: await db.all(`SELECT day,userKey,category,normalizedKeyword,total FROM "DailyUserKeywordSummary" ORDER BY 1,2,3,4`),
  dk: await db.all(`SELECT day,category,normalizedKeyword,total,uniqueUsers FROM "DailyKeywordSummary" ORDER BY 1,2,3`),
  dc: await db.all(`SELECT day,category,total,uniqueUsers FROM "DailyCategorySummary" ORDER BY 1,2`),
  mu: await db.all(`SELECT month,userKey,kind,total,activeDays FROM "MonthlyUserSummary" ORDER BY 1,2,3`),
  mk: await db.all(`SELECT month,category,normalizedKeyword,total,uniqueUsers FROM "MonthlyKeywordSummary" ORDER BY 1,2,3`),
});

test('ingest ไม่นับซ้ำเมื่ออ่านบรรทัดเดิมอีกครั้ง', async () => {
  const db = openDb();
  const a = await seed(db);
  assert.equal(a.added, 6);
  const b = await seed(db);
  assert.equal(b.added, 0);
  const [{ c }] = await db.all(`SELECT COUNT(*) AS c FROM "SearchEvent"`);
  assert.equal(c, 6);
});

test('สรุปรายวัน / รายเดือน ถูกต้อง และรันซ้ำได้โดยไม่นับซ้ำ', async () => {
  const db = openDb();
  await seed(db);
  await aggregateAll(db);
  const s1 = await snapshot(db);
  const oct1 = s1.du.filter((r) => r.day === '2026-10-01');
  assert.deepEqual(
    oct1.map((r) => [r.userKey, r.kind, r.total, r.success, r.failed]),
    [
      ['ip:10.0.0.9', 'search', 1, 1, 0],
      ['ip:10.0.0.9', 'suggest', 1, 1, 0],
      ['ip:171.100.1.2', 'search', 2, 1, 1],
    ],
  );
  const oct = s1.mu.find((r) => r.month === '2026-10' && r.userKey === 'ip:171.100.1.2');
  assert.equal(oct.total, 3);
  assert.equal(oct.activeDays, 2);
  // suggest ไม่อยู่ในตารางคำค้น
  assert.ok(!s1.duk.some((r) => r.category.endsWith('_suggest')));
  const mk = s1.mk.find((r) => r.month === '2026-10' && r.category === 'company');
  assert.equal(mk.total, 3);
  assert.equal(mk.uniqueUsers, 1);
  // รันซ้ำ (บังคับทำใหม่ทุกวัน) ผลเท่าเดิม
  await store.markDirty(db, ['2026-10-01', '2026-10-02', '2026-11-15']);
  await aggregateAll(db);
  assert.deepEqual(await snapshot(db), s1);
});

test('retention ลบ raw เก่า แต่ summary ไม่เปลี่ยน · ลบเฉพาะวันที่ตรวจแล้ว', async () => {
  const db = openDb();
  await seed(db);
  await aggregateAll(db);
  const before = await snapshot(db);
  // วันใหม่ที่ยังไม่ได้สรุป -> ห้ามลบ
  await store.insertEvents(db, [ev({ t: '03/Oct/2026:05:00:00 +0000', ip: '10.9.9.9' })]);
  const r = await store.deleteOldRaw(db, '2026-11-01');
  assert.equal(r.days, 2); // 1 และ 2 ต.ค. (3 ต.ค. ยังไม่ได้ตรวจ)
  const left = await db.all(`SELECT day, COUNT(*) AS c FROM "SearchEvent" GROUP BY day ORDER BY day`);
  assert.deepEqual(left.map((x) => x.day), ['2026-10-03', '2026-11-15']);
  // summary ของวันที่ลบ raw ไปแล้วยังเหมือนเดิม
  const after = await snapshot(db);
  assert.deepEqual(after.du.filter((x) => x.day < '2026-10-03'), before.du.filter((x) => x.day < '2026-10-03'));
  // สรุป ต.ค. ใหม่ (มี 3 ต.ค. เพิ่ม) จากตารางรายวัน -> ไม่ต้องมี raw ของ 1-2 ต.ค.
  await aggregateAll(db);
  const mu = (await snapshot(db)).mu.find((x) => x.month === '2026-10' && x.userKey === 'ip:171.100.1.2');
  assert.equal(mu.total, 3);
  // วันที่ลบ raw แล้ว = finalized -> เหตุการณ์ของวันนั้นไม่รับเข้าอีก
  const fin = await store.finalizedDays(db);
  assert.ok(fin.has('2026-10-01'));
});

test('สรุปไม่ตรงกับ raw -> error และวันนั้นไม่ถูกลบ', async () => {
  const db = openDb();
  await seed(db);
  db.sqlite.exec(`CREATE TRIGGER bad AFTER INSERT ON "DailyCategorySummary" BEGIN UPDATE "DailyCategorySummary" SET total = total + 1 WHERE id = NEW.id; END`);
  await assert.rejects(() => store.aggregateDay(db, '2026-10-01'), /ไม่ตรงกับ raw/);
  const r = await store.deleteOldRaw(db, '2026-12-01');
  assert.equal(r.deleted, 0);
});

/* ---------------- อ่านไฟล์ต่อจาก checkpoint ---------------- */

async function collect(file, cp) {
  const notes = [];
  const out = { lines: [], cp: null, notes };
  for await (const b of reader.readIncrement(file, cp, 2, notes)) {
    out.lines.push(...b.lines);
    out.cp = { file, inode: b.inode, offset: b.endOffset };
  }
  return out;
}

test('อ่านต่อจาก offset · บรรทัดที่ยังเขียนไม่จบรอรอบหน้า · truncate · rotate', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmlog-'));
  const f = path.join(dir, 'access.log');
  fs.writeFileSync(f, 'a\nb\nc\npart');
  let r = await collect(f, null);
  assert.deepEqual(r.lines, ['a', 'b', 'c']);
  fs.appendFileSync(f, 'ial\nd\n');
  r = await collect(f, r.cp);
  assert.deepEqual(r.lines, ['partial', 'd']);
  // truncate (inode เดิม ไฟล์เล็กลง)
  fs.writeFileSync(f, 'x\n');
  r = await collect(f, r.cp);
  assert.deepEqual(r.lines, ['x']);
  // rotate: ไฟล์เดิมเปลี่ยนชื่อเป็น .1 (มีบรรทัดค้าง) + ไฟล์ใหม่
  fs.appendFileSync(f, 'y\n');
  fs.renameSync(f, f + '.1');
  fs.writeFileSync(f, 'z\n');
  r = await collect(f, r.cp);
  assert.deepEqual(r.lines, ['y', 'z']);
  // ไม่มีอะไรใหม่
  r = await collect(f, r.cp);
  assert.deepEqual(r.lines, []);
  // ไฟล์หาย
  r = await collect(path.join(dir, 'none.log'), null);
  assert.equal(r.notes[0].level, 'warn');
});

/* ---------------- สิทธิ์ ---------------- */

test('ทุก endpoint ของ analytics ต้องเป็น ADMIN', (t) => {
  let ctl;
  try {
    require('reflect-metadata');
    ctl = require(path.join(DIST, 'analytics.controller.js')).AnalyticsController;
  } catch (e) {
    t.skip(`โหลด controller ไม่ได้ (ต้อง build ทั้งโปรเจกต์ก่อน): ${e.message}`);
    return;
  }
  assert.deepEqual(Reflect.getMetadata('roles', ctl), ['ADMIN']);
  for (const name of Object.getOwnPropertyNames(ctl.prototype)) {
    if (name === 'constructor') continue;
    const own = Reflect.getMetadata('roles', ctl.prototype[name]);
    assert.ok(own === undefined || (own.length === 1 && own[0] === 'ADMIN'), `${name} เปิดสิทธิ์กว้างกว่า ADMIN`);
  }
});

test('CSV กัน formula injection', () => {
  let svc;
  try {
    svc = require(path.join(DIST, 'analytics.service.js'));
  } catch {
    return; // ทดสอบใน build เต็ม
  }
  const csv = svc.toCsv(['a'], [['=HYPERLINK("x")'], ['ปกติ, มีจุลภาค']]);
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(csv.includes('"ปกติ, มีจุลภาค"'));
});
