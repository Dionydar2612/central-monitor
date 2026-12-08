// =====================================================================
// analytics/store.ts - เขียน / สรุป / ลบข้อมูลค้นหาใน SQLite ด้วย SQL ตรง (ไม่โหลด raw ทั้งหมดเข้าหน่วยความจำ)
// =====================================================================
// ตาราง (prisma/schema.prisma · migration 20261208090000_search_analytics):
//   SearchEvent            raw ต่อครั้ง (เก็บ SEARCH_RAW_RETENTION_DAYS วัน)
//   DailyUserSummary       ต่อวัน x ผู้ใช้ x kind           (เก็บถาวร)
//   DailyUserKeywordSummary ต่อวัน x ผู้ใช้ x คำค้น (search)  (เก็บถาวร -> สถิติคำค้นของผู้ใช้ย้อนหลัง)
//   DailyKeywordSummary    ต่อวัน x คำค้น                   (เก็บถาวร)
//   DailyCategorySummary   ต่อวัน x หมวด                    (เก็บถาวร)
//   MonthlyUserSummary / MonthlyKeywordSummary  คำนวณใหม่จากตารางรายวันได้ทุกเมื่อ (ไม่ต้องมี raw)
//   SearchDay              สถานะต่อวัน: สรุปแล้ว / ตรวจแล้ว / ลบ raw แล้ว
// ทุกขั้นรันซ้ำได้: สรุปวัน = ลบของวันนั้นแล้วคำนวณใหม่จาก raw · เดือน = คำนวณใหม่จากรายวัน
// ลบ raw เฉพาะวันที่ตรวจแล้วว่า summary ตรงกับ raw และสรุปรายเดือนหลังจากนั้นแล้ว

import type { SearchEventInput } from './core';

export interface Db {
  run(sql: string, params?: unknown[]): Promise<number>;
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

const STATUS_COLS = `
  SUM(CASE WHEN searchStatus='SUCCESS' THEN 1 ELSE 0 END),
  SUM(CASE WHEN searchStatus='NO_RESULT' THEN 1 ELSE 0 END),
  SUM(CASE WHEN searchStatus='ERROR' THEN 1 ELSE 0 END),
  SUM(CASE WHEN searchStatus='DENIED' THEN 1 ELSE 0 END),
  SUM(CASE WHEN searchStatus='UNKNOWN' THEN 1 ELSE 0 END)`;
const SUM_COLS = `SUM(total), SUM(success), SUM(noResult), SUM(failed), SUM(denied), SUM(unknown)`;
const COUNT_COLS = `total, success, noResult, failed, denied, unknown`;

const EVENT_COLS = [
  'sourceEventId', 'source', 'userKey', 'identity', 'clientIp', 'endpoint', 'category', 'kind',
  'originalQuery', 'normalizedQuery', 'jid', 'httpStatus', 'searchStatus', 'resultCount',
  'responseSize', 'browser', 'os', 'searchedAt', 'day',
] as const;

const num = (v: unknown) => (typeof v === 'bigint' ? Number(v) : Number(v ?? 0));

// วันที่ลบ raw ไปแล้ว: เหตุการณ์ของวันเหล่านี้ไม่รับเข้าอีก (กันนับซ้ำเมื่ออ่านไฟล์เก่าซ้ำ)
export async function finalizedDays(db: Db): Promise<Set<string>> {
  const rows = await db.all<{ day: string }>(`SELECT day FROM "SearchDay" WHERE rawDeletedAt IS NOT NULL`);
  return new Set(rows.map((r) => r.day));
}

// INSERT OR IGNORE ทีละ 200 แถว (sourceEventId unique) -> คืนจำนวนที่เพิ่มจริง + วันที่มีของใหม่
export async function insertEvents(db: Db, events: SearchEventInput[]): Promise<{ added: number; days: string[] }> {
  let added = 0;
  const days = new Set<string>();
  for (let i = 0; i < events.length; i += 200) {
    const chunk = events.slice(i, i + 200);
    const ph = chunk.map(() => `(${EVENT_COLS.map(() => '?').join(',')})`).join(',');
    const params: unknown[] = [];
    for (const e of chunk) for (const c of EVENT_COLS) params.push(e[c] ?? null);
    const n = await db.run(`INSERT OR IGNORE INTO "SearchEvent" (${EVENT_COLS.join(',')}) VALUES ${ph}`, params);
    if (n > 0) for (const e of chunk) days.add(e.day);
    added += n;
  }
  if (days.size) await markDirty(db, [...days]);
  return { added, days: [...days] };
}

export async function markDirty(db: Db, days: string[]) {
  for (const d of days) {
    await db.run(`INSERT OR IGNORE INTO "SearchDay" (day, eventCount) VALUES (?, 0)`, [d]);
    await db.run(
      `UPDATE "SearchDay" SET aggregatedAt=NULL, verifiedAt=NULL, monthAggregatedAt=NULL WHERE day=? AND rawDeletedAt IS NULL`,
      [d],
    );
  }
}

export async function dirtyDays(db: Db): Promise<string[]> {
  const rows = await db.all<{ day: string }>(
    `SELECT day FROM "SearchDay" WHERE rawDeletedAt IS NULL AND (verifiedAt IS NULL OR monthAggregatedAt IS NULL) ORDER BY day`,
  );
  return rows.map((r) => r.day);
}

// สรุป 1 วันจาก raw (ลบของเดิมก่อน -> รันซ้ำไม่นับซ้ำ) แล้วตรวจว่าตรงกับ raw
export async function aggregateDay(db: Db, day: string, now = new Date().toISOString()) {
  await db.run(`DELETE FROM "DailyUserSummary" WHERE day=?`, [day]);
  await db.run(
    `INSERT INTO "DailyUserSummary" (day, userKey, identity, userLabel, kind, ${COUNT_COLS}, uniqueKeywords, lastSearchedAt)
     SELECT day, userKey, MAX(identity), MAX(clientIp), kind, COUNT(*), ${STATUS_COLS},
            COUNT(DISTINCT normalizedQuery), MAX(searchedAt)
     FROM "SearchEvent" WHERE day=? GROUP BY day, userKey, kind`,
    [day],
  );
  await db.run(`DELETE FROM "DailyUserKeywordSummary" WHERE day=?`, [day]);
  await db.run(
    `INSERT INTO "DailyUserKeywordSummary" (day, userKey, category, normalizedKeyword, displayKeyword, ${COUNT_COLS}, lastSearchedAt)
     SELECT day, userKey, category, normalizedQuery, MIN(originalQuery), COUNT(*), ${STATUS_COLS}, MAX(searchedAt)
     FROM "SearchEvent" WHERE day=? AND kind='search' AND normalizedQuery IS NOT NULL
     GROUP BY day, userKey, category, normalizedQuery`,
    [day],
  );
  await db.run(`DELETE FROM "DailyKeywordSummary" WHERE day=?`, [day]);
  await db.run(
    `INSERT INTO "DailyKeywordSummary" (day, category, normalizedKeyword, displayKeyword, ${COUNT_COLS}, uniqueUsers)
     SELECT day, category, normalizedKeyword, MIN(displayKeyword), ${SUM_COLS}, COUNT(*)
     FROM "DailyUserKeywordSummary" WHERE day=? GROUP BY day, category, normalizedKeyword`,
    [day],
  );
  await db.run(`DELETE FROM "DailyCategorySummary" WHERE day=?`, [day]);
  await db.run(
    `INSERT INTO "DailyCategorySummary" (day, category, kind, ${COUNT_COLS}, uniqueUsers)
     SELECT day, category, MAX(kind), COUNT(*), ${STATUS_COLS}, COUNT(DISTINCT userKey)
     FROM "SearchEvent" WHERE day=? GROUP BY day, category`,
    [day],
  );
  // ตรวจ: จำนวน raw = ผลรวมใน summary ทั้ง 2 มุม
  const [raw] = await db.all<{ n: unknown }>(`SELECT COUNT(*) AS n FROM "SearchEvent" WHERE day=?`, [day]);
  const [byUser] = await db.all<{ n: unknown }>(`SELECT COALESCE(SUM(total),0) AS n FROM "DailyUserSummary" WHERE day=?`, [day]);
  const [byCat] = await db.all<{ n: unknown }>(`SELECT COALESCE(SUM(total),0) AS n FROM "DailyCategorySummary" WHERE day=?`, [day]);
  const n = num(raw.n);
  if (num(byUser.n) !== n || num(byCat.n) !== n) {
    throw new Error(`สรุปวันที่ ${day} ไม่ตรงกับ raw (raw=${n} user=${num(byUser.n)} category=${num(byCat.n)})`);
  }
  await db.run(
    `INSERT INTO "SearchDay" (day, eventCount, aggregatedAt, verifiedAt) VALUES (?, ?, ?, ?)
     ON CONFLICT(day) DO UPDATE SET eventCount=excluded.eventCount, aggregatedAt=excluded.aggregatedAt, verifiedAt=excluded.verifiedAt`,
    [day, n, now, now],
  );
  return n;
}

// สรุปเดือนจากตารางรายวัน (ไม่ต้องมี raw -> ทำซ้ำได้เสมอ ผลเท่าเดิม)
export async function aggregateMonth(db: Db, month: string, now = new Date().toISOString()) {
  const like = `${month}-%`;
  await db.run(`DELETE FROM "MonthlyUserSummary" WHERE month=?`, [month]);
  await db.run(
    `INSERT INTO "MonthlyUserSummary" (month, userKey, identity, userLabel, kind, ${COUNT_COLS}, activeDays, lastSearchedAt)
     SELECT ?, userKey, MAX(identity), MAX(userLabel), kind, ${SUM_COLS}, COUNT(*), MAX(lastSearchedAt)
     FROM "DailyUserSummary" WHERE day LIKE ? GROUP BY userKey, kind`,
    [month, like],
  );
  await db.run(`DELETE FROM "MonthlyKeywordSummary" WHERE month=?`, [month]);
  await db.run(
    `INSERT INTO "MonthlyKeywordSummary" (month, category, normalizedKeyword, displayKeyword, ${COUNT_COLS}, uniqueUsers)
     SELECT ?, category, normalizedKeyword, MIN(displayKeyword), ${SUM_COLS}, COUNT(DISTINCT userKey)
     FROM "DailyUserKeywordSummary" WHERE day LIKE ? GROUP BY category, normalizedKeyword`,
    [month, like],
  );
  await db.run(
    `UPDATE "SearchDay" SET monthAggregatedAt=? WHERE day LIKE ? AND verifiedAt IS NOT NULL`,
    [now, like],
  );
}

// ลบ raw ที่เก่ากว่า cutoffDay (ไม่รวม) เฉพาะวันที่ตรวจแล้ว + สรุปรายเดือนหลังตรวจแล้ว · summary ไม่ถูกแตะ
export async function deleteOldRaw(db: Db, cutoffDay: string, now = new Date().toISOString()) {
  const days = await db.all<{ day: string }>(
    `SELECT day FROM "SearchDay" WHERE day < ? AND rawDeletedAt IS NULL
       AND verifiedAt IS NOT NULL AND monthAggregatedAt IS NOT NULL AND monthAggregatedAt >= verifiedAt
     ORDER BY day`,
    [cutoffDay],
  );
  let deleted = 0;
  for (const { day } of days) {
    deleted += await db.run(`DELETE FROM "SearchEvent" WHERE day=?`, [day]);
    await db.run(`UPDATE "SearchDay" SET rawDeletedAt=? WHERE day=?`, [now, day]);
  }
  return { days: days.length, deleted };
}

export { num };
