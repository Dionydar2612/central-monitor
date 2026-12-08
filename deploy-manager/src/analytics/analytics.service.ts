import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { createHash } from 'crypto';
import * as path from 'path';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, loadRules, localDay, maskIp, parseLine, toSearchEvent } from './core';
import type { EndpointRule, SearchEventInput } from './core';
import { readIncrement } from './reader';
import type { ReadPlanNote } from './reader';
import { aggregateDay, aggregateMonth, deleteOldRaw, dirtyDays, finalizedDays, insertEvents, num } from './store';
import type { Db } from './store';

// ---------------------------------------------------------------------
// ตั้งค่า (docker/.env -> docker-compose -> env ของ container)
// ---------------------------------------------------------------------
function cfg() {
  const env = process.env;
  return {
    enabled: (env.SEARCH_ANALYTICS_ENABLED ?? 'true').trim().toLowerCase() !== 'false',
    dir: env.SEARCH_LOG_DIR || '/search-logs',
    files: (env.SEARCH_LOG_FILES || 'intellex_access.log').split(',').map((s) => s.trim()).filter(Boolean),
    retentionDays: Math.max(1, Number(env.SEARCH_RAW_RETENTION_DAYS) || 30),
    tz: env.SEARCH_ANALYTICS_TIMEZONE || 'Asia/Bangkok',
    intervalMin: Math.max(5, Number(env.SEARCH_SYNC_INTERVAL_MINUTES) || 60),
    batchLines: 20000,
  };
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const n = num;

// ชื่อที่แสดงของผู้ใช้: log ยังไม่มีตัวตนจริง -> IP (ประมาณการ)
function userView(r: { userKey: string; identity?: string | null; userLabel?: string | null }, fullIp = false) {
  const verified = r.identity === 'VERIFIED';
  const id = r.userKey.replace(/^(ip|user):/, '');
  return {
    userKey: r.userKey,
    identity: verified ? 'VERIFIED' : 'ESTIMATED_IP',
    name: verified ? id : `IP ${fullIp ? id : maskIp(id)}`,
    email: verified && id.includes('@') ? id : null,
  };
}

function counts(r: Record<string, unknown>) {
  const total = n(r.total);
  const success = n(r.success);
  return {
    total,
    success,
    noResult: n(r.noResult),
    failed: n(r.failed),
    denied: n(r.denied),
    unknown: n(r.unknown),
    successRate: total ? Math.round((success / total) * 1000) / 10 : null,
  };
}

function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // กัน formula injection เมื่อเปิดใน Excel
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toCsv(head: string[], rows: unknown[][]): string {
  return '﻿' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

const SUMS = `SUM(total) AS total, SUM(success) AS success, SUM(noResult) AS noResult, SUM(failed) AS failed, SUM(denied) AS denied, SUM(unknown) AS unknown`;

@Injectable()
export class AnalyticsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Analytics');
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  private nextRunAt: Date | null = null;
  private rules: EndpointRule[] = [];

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  /* ---------- SQL ผ่าน Prisma (raw) ---------- */
  private dbOf(client: { $executeRawUnsafe: Function; $queryRawUnsafe: Function }): Db {
    return {
      run: async (sql, params = []) => Number(await client.$executeRawUnsafe(sql, ...params)),
      all: async (sql, params = []) => {
        const rows = (await client.$queryRawUnsafe(sql, ...params)) as Record<string, unknown>[];
        return rows.map((r) => {
          const o: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(r)) o[k] = typeof v === 'bigint' ? Number(v) : v;
          return o;
        }) as never;
      },
    };
  }
  private get db(): Db {
    return this.dbOf(this.prisma as never);
  }
  private tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    return this.prisma.$transaction((t) => fn(this.dbOf(t as never)), { timeout: 120_000 });
  }

  /* ---------- ตั้งเวลา ---------- */
  async onModuleInit() {
    const c = cfg();
    try {
      this.rules = loadRules(process.env.SEARCH_ENDPOINT_RULES);
    } catch (e) {
      this.log.error(`SEARCH_ENDPOINT_RULES ผิดรูปแบบ ใช้ค่าปริยาย: ${(e as Error).message}`);
      this.rules = loadRules();
    }
    // รอบที่ค้างจาก container หยุดกลางคัน -> FAILED (ข้อมูลที่บันทึกแล้วยังอยู่ รอบหน้าทำต่อจาก checkpoint)
    await this.db
      .run(`UPDATE "SearchSyncRun" SET status='FAILED', finishedAt=?, error=? WHERE status='RUNNING'`, [
        new Date().toISOString(),
        'หยุดกลางคัน (container restart) · รอบถัดไปทำต่อจาก checkpoint',
      ])
      .catch(() => undefined);
    if (!c.enabled) return;
    const schedule = (ms: number) => {
      this.nextRunAt = new Date(Date.now() + ms);
      this.timer = setTimeout(async () => {
        await this.sync('schedule').catch(() => undefined);
        schedule(cfg().intervalMin * 60_000);
      }, ms);
    };
    schedule(30_000);
  }

  onModuleDestroy() {
    if (this.timer) clearTimeout(this.timer);
  }

  /* ---------- ซิงก์: อ่าน log -> raw -> สรุป -> ตรวจ -> ลบ raw เก่า ---------- */
  async sync(trigger: 'schedule' | 'manual', userId?: number) {
    if (this.running) throw new ConflictException('กำลังซิงก์อยู่ รอให้รอบนี้จบก่อน');
    this.running = true;
    const c = cfg();
    const started = new Date().toISOString();
    await this.db.run(`INSERT INTO "SearchSyncRun" (triggeredBy, startedAt, status) VALUES (?, ?, 'RUNNING')`, [trigger, started]);
    const [{ id }] = await this.db.all<{ id: number }>(`SELECT MAX(id) AS id FROM "SearchSyncRun"`);
    const auditRow = userId
      ? await this.audit.start({ userId, operationType: 'analytics.sync', detail: `files=${c.files.join(',')}` })
      : null;
    const notes: ReadPlanNote[] = [];
    let linesRead = 0;
    let eventsAdded = 0;
    let daysAggregated = 0;
    let rawDeleted = 0;
    try {
      const finalized = await finalizedDays(this.db);
      for (const name of c.files) {
        const file = path.join(c.dir, name);
        const [cp] = await this.db.all<{ inode: string; offset: number }>(
          `SELECT inode, "offset" FROM "SearchLogCheckpoint" WHERE file=?`,
          [name],
        );
        for await (const batch of readIncrement(file, cp ? { file, inode: cp.inode, offset: n(cp.offset) } : null, c.batchLines, notes)) {
          const events: SearchEventInput[] = [];
          for (const line of batch.lines) {
            const rec = this.rules.some((r) => line.includes(r.path)) ? parseLine(line) : null; // คัดเร็วก่อน parse
            if (!rec) continue;
            const hash = createHash('sha1').update(line).digest('hex');
            const ev = toSearchEvent(rec, this.rules, { source: name, lineHash: hash, tz: c.tz });
            if (ev && !finalized.has(ev.day)) events.push(ev);
          }
          await this.tx(async (db) => {
            const r = await insertEvents(db, events);
            eventsAdded += r.added;
            await db.run(
              `INSERT INTO "SearchLogCheckpoint" (file, inode, "offset", updatedAt) VALUES (?, ?, ?, ?)
               ON CONFLICT(file) DO UPDATE SET inode=excluded.inode, "offset"=excluded."offset", updatedAt=excluded.updatedAt`,
              [name, batch.inode, batch.endOffset, new Date().toISOString()],
            );
          });
          linesRead += batch.lines.length;
          if (linesRead % 200000 < c.batchLines) {
            await this.db.run(`UPDATE "SearchSyncRun" SET linesRead=?, eventsAdded=? WHERE id=?`, [linesRead, eventsAdded, id]);
          }
        }
      }
      // สรุปวันที่มีของใหม่ แล้วสรุปเดือนของวันเหล่านั้น
      const days = await dirtyDays(this.db);
      for (const d of days) {
        await this.tx((db) => aggregateDay(db, d));
        daysAggregated++;
      }
      for (const m of [...new Set(days.map((d) => d.slice(0, 7)))]) {
        await this.tx((db) => aggregateMonth(db, m));
      }
      // ลบ raw ที่เก่ากว่า retention (เฉพาะวันที่ตรวจสรุปแล้ว)
      const cutoff = addDays(localDay(new Date(), c.tz), -c.retentionDays + 1);
      const del = await this.tx((db) => deleteOldRaw(db, cutoff));
      rawDeleted = del.deleted;
      const warn = notes.filter((x) => x.level === 'warn').map((x) => x.message).join(' · ');
      await this.db.run(
        `UPDATE "SearchSyncRun" SET status='SUCCESS', finishedAt=?, linesRead=?, eventsAdded=?, daysAggregated=?, rawDeleted=?, error=? WHERE id=?`,
        [new Date().toISOString(), linesRead, eventsAdded, daysAggregated, rawDeleted, warn || null, id],
      );
      if (auditRow) await this.audit.finish(auditRow.id, 'success');
      this.log.log(`sync ok lines=${linesRead} events+${eventsAdded} days=${daysAggregated} rawDeleted=${rawDeleted}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await this.db.run(
        `UPDATE "SearchSyncRun" SET status='FAILED', finishedAt=?, linesRead=?, eventsAdded=?, daysAggregated=?, error=? WHERE id=?`,
        [new Date().toISOString(), linesRead, eventsAdded, daysAggregated, msg.slice(0, 2000), id],
      );
      if (auditRow) await this.audit.finish(auditRow.id, 'failed', msg);
      this.log.error(`sync failed: ${msg}`);
      throw e;
    } finally {
      this.running = false;
    }
    return this.syncStatus();
  }

  // กดซิงก์จากหน้าเว็บ: ตอบทันที งานรันต่อเบื้องหลัง (ไฟล์ใหญ่รอบแรกใช้เวลาหลายนาที)
  startManualSync(userId: number) {
    if (this.running) throw new ConflictException('กำลังซิงก์อยู่ รอให้รอบนี้จบก่อน');
    this.sync('manual', userId).catch(() => undefined);
    return { started: true };
  }

  async syncStatus() {
    const c = cfg();
    const [last] = await this.db.all(`SELECT * FROM "SearchSyncRun" ORDER BY id DESC LIMIT 1`);
    const [ok] = await this.db.all(`SELECT * FROM "SearchSyncRun" WHERE status='SUCCESS' ORDER BY id DESC LIMIT 1`);
    const cps = await this.db.all(`SELECT file, "offset", updatedAt FROM "SearchLogCheckpoint"`);
    const [range] = await this.db.all<{ first: string; last: string }>(
      `SELECT MIN(day) AS first, MAX(day) AS last FROM "SearchDay"`,
    );
    const [raw] = await this.db.all<{ first: string; cnt: number }>(
      `SELECT MIN(day) AS first, COUNT(*) AS cnt FROM "SearchEvent"`,
    );
    const lastOk = ok?.finishedAt ? new Date(String(ok.finishedAt)) : null;
    return {
      enabled: c.enabled,
      running: this.running,
      intervalMinutes: c.intervalMin,
      retentionDays: c.retentionDays,
      timezone: c.tz,
      files: c.files,
      nextRunAt: c.enabled && this.nextRunAt ? this.nextRunAt.toISOString() : null,
      lastRun: last ?? null,
      lastSuccessAt: lastOk ? lastOk.toISOString() : null,
      stale: !lastOk || Date.now() - lastOk.getTime() > 2 * c.intervalMin * 60_000 + 10 * 60_000,
      checkpoints: cps,
      dataFrom: range?.first ?? null,
      dataTo: range?.last ?? null,
      rawFrom: raw?.first ?? null,
      rawEvents: n(raw?.cnt),
    };
  }

  /* ---------- อ่านสถิติ (อ่านจาก summary เท่านั้น ไม่คำนวณจาก raw) ---------- */
  range(from?: string, to?: string) {
    const tz = cfg().tz;
    const t = to && DAY_RE.test(to) ? to : localDay(new Date(), tz);
    const f = from && DAY_RE.test(from) ? from : addDays(t, -29);
    if ((from && !DAY_RE.test(from)) || (to && !DAY_RE.test(to))) throw new BadRequestException('วันที่ต้องเป็น YYYY-MM-DD');
    if (f > t) throw new BadRequestException('วันเริ่มต้องไม่เกินวันสิ้นสุด');
    return { from: f, to: t };
  }

  async overview(from?: string, to?: string) {
    const r = this.range(from, to);
    const p = [r.from, r.to];
    const byKind = await this.db.all(
      `SELECT kind, ${SUMS} FROM "DailyCategorySummary" WHERE day BETWEEN ? AND ? GROUP BY kind`,
      p,
    );
    const search = byKind.find((x) => x.kind === 'search') ?? {};
    const suggest = byKind.find((x) => x.kind === 'suggest') ?? {};
    const [au] = await this.db.all<{ c: number }>(
      `SELECT COUNT(DISTINCT userKey) AS c FROM "DailyUserSummary" WHERE kind='search' AND day BETWEEN ? AND ?`,
      p,
    );
    const daily = await this.db.all(
      `SELECT c.day AS day, ${SUMS.replace(/SUM\((\w+)\)/g, 'SUM(c.$1)')},
              (SELECT COUNT(DISTINCT u.userKey) FROM "DailyUserSummary" u WHERE u.day=c.day AND u.kind='search') AS users
       FROM "DailyCategorySummary" c WHERE c.kind='search' AND c.day BETWEEN ? AND ? GROUP BY c.day ORDER BY c.day`,
      p,
    );
    const monthly = await this.db.all(
      `SELECT substr(day,1,7) AS month, ${SUMS} FROM "DailyCategorySummary"
       WHERE kind='search' AND day >= ? GROUP BY substr(day,1,7) ORDER BY month`,
      [addDays(r.to, -365).slice(0, 7) + '-01'],
    );
    const byCategory = await this.db.all(
      `SELECT category, MAX(kind) AS kind, ${SUMS} FROM "DailyCategorySummary" WHERE day BETWEEN ? AND ? GROUP BY category ORDER BY total DESC`,
      p,
    );
    const topUsers = await this.db.all(
      `SELECT userKey, MAX(identity) AS identity, ${SUMS}, COUNT(*) AS activeDays FROM "DailyUserSummary"
       WHERE kind='search' AND day BETWEEN ? AND ? GROUP BY userKey ORDER BY total DESC LIMIT 10`,
      p,
    );
    const topKeywords = await this.topKeywords(r.from, r.to, undefined, 15);
    const users = n(au?.c);
    const total = n(search.total);
    return {
      range: r,
      totals: { ...counts(search), activeUsers: users, avgPerUser: users ? Math.round((total / users) * 10) / 10 : null },
      suggest: counts(suggest),
      daily: daily.map((d) => ({ day: d.day, users: n(d.users), ...counts(d) })),
      monthly: monthly.map((m) => ({ month: m.month, ...counts(m) })),
      byCategory: byCategory.map((x) => ({ category: x.category, kind: x.kind, ...counts(x) })),
      topUsers: topUsers.map((u) => ({ ...userView(u as never), activeDays: n(u.activeDays), ...counts(u) })),
      topKeywords,
    };
  }

  async topKeywords(from?: string, to?: string, category?: string, limit = 20) {
    const r = this.range(from, to);
    const rows = await this.db.all(
      `SELECT category, normalizedKeyword, MIN(displayKeyword) AS keyword, ${SUMS}, COUNT(DISTINCT userKey) AS uniqueUsers
       FROM "DailyUserKeywordSummary" WHERE day BETWEEN ? AND ? ${category ? 'AND category=?' : ''}
       GROUP BY category, normalizedKeyword ORDER BY total DESC, keyword LIMIT ?`,
      category ? [r.from, r.to, category, Math.min(200, limit)] : [r.from, r.to, Math.min(200, limit)],
    );
    return rows.map((k) => ({ category: k.category, keyword: k.keyword, uniqueUsers: n(k.uniqueUsers), ...counts(k) }));
  }

  async daily(from?: string, to?: string) {
    return (await this.overview(from, to)).daily;
  }

  async users(q: {
    from?: string;
    to?: string;
    search?: string;
    sort?: string;
    page?: string;
    pageSize?: string;
  }) {
    const r = this.range(q.from, q.to);
    const page = Math.max(1, Number(q.page) || 1);
    const size = Math.min(200, Math.max(1, Number(q.pageSize) || 50));
    const sort =
      ({ total: 'total DESC', active: 'activeDays DESC, total DESC', last: 'lastActive DESC', failed: 'failed DESC', name: 'userKey ASC' } as Record<string, string>)[
        q.sort || 'total'
      ] ?? 'total DESC';
    const where = [`day BETWEEN ? AND ?`];
    const params: unknown[] = [r.from, r.to];
    if (q.search?.trim()) {
      where.push(`(userKey LIKE ? OR userLabel LIKE ?)`);
      const s = `%${q.search.trim().replace(/[%_]/g, '')}%`;
      params.push(s, s);
    }
    const base = `FROM "DailyUserSummary" WHERE ${where.join(' AND ')} GROUP BY userKey`;
    const [cnt] = await this.db.all<{ c: number }>(`SELECT COUNT(*) AS c FROM (SELECT userKey ${base})`, params);
    const rows = await this.db.all(
      `SELECT userKey, MAX(identity) AS identity,
              SUM(CASE WHEN kind='search' THEN total ELSE 0 END) AS total,
              SUM(CASE WHEN kind='search' THEN success ELSE 0 END) AS success,
              SUM(CASE WHEN kind='search' THEN noResult ELSE 0 END) AS noResult,
              SUM(CASE WHEN kind='search' THEN failed ELSE 0 END) AS failed,
              SUM(CASE WHEN kind='search' THEN denied ELSE 0 END) AS denied,
              SUM(CASE WHEN kind='search' THEN unknown ELSE 0 END) AS unknown,
              SUM(CASE WHEN kind='suggest' THEN total ELSE 0 END) AS suggest,
              COUNT(DISTINCT day) AS activeDays,
              MAX(CASE WHEN kind='search' THEN lastSearchedAt END) AS lastSearch,
              MAX(lastSearchedAt) AS lastActive
       ${base} ORDER BY ${sort} LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return {
      range: r,
      page,
      pageSize: size,
      totalRows: n(cnt?.c),
      rows: rows.map((u) => ({
        ...userView(u as never),
        ...counts(u),
        suggest: n(u.suggest),
        activeDays: n(u.activeDays),
        lastSearch: u.lastSearch ?? null,
        lastActive: u.lastActive ?? null,
      })),
    };
  }

  async userDetail(userKey: string, from?: string, to?: string) {
    const r = this.range(from, to);
    const [prof] = await this.db.all(
      `SELECT userKey, MAX(identity) AS identity, MIN(day) AS firstDay, MAX(lastSearchedAt) AS lastActive
       FROM "DailyUserSummary" WHERE userKey=? GROUP BY userKey`,
      [userKey],
    );
    if (!prof) throw new NotFoundException('ไม่พบผู้ใช้นี้ในสถิติ');
    const [tot] = await this.db.all(
      `SELECT ${SUMS}, COUNT(*) AS activeDays, MAX(lastSearchedAt) AS lastSearch FROM "DailyUserSummary"
       WHERE userKey=? AND kind='search' AND day BETWEEN ? AND ?`,
      [userKey, r.from, r.to],
    );
    const daily = await this.db.all(
      `SELECT day, ${SUMS} FROM "DailyUserSummary" WHERE userKey=? AND kind='search' AND day BETWEEN ? AND ? GROUP BY day ORDER BY day`,
      [userKey, r.from, r.to],
    );
    const monthly = await this.db.all(
      `SELECT month, ${SUMS}, SUM(activeDays) AS activeDays FROM "MonthlyUserSummary" WHERE userKey=? AND kind='search' GROUP BY month ORDER BY month`,
      [userKey],
    );
    const env = await this.db.all(
      `SELECT browser, os, COUNT(*) AS c FROM "SearchEvent" WHERE userKey=? GROUP BY browser, os ORDER BY c DESC LIMIT 5`,
      [userKey],
    );
    return {
      range: r,
      user: { ...userView(prof as never, true), firstDay: prof.firstDay, lastActive: prof.lastActive },
      totals: { ...counts(tot ?? {}), activeDays: n(tot?.activeDays), lastSearch: tot?.lastSearch ?? null },
      daily: daily.map((d) => ({ day: d.day, ...counts(d) })),
      monthly: monthly.map((m) => ({ month: m.month, activeDays: n(m.activeDays), ...counts(m) })),
      clients: env.map((e) => ({ browser: e.browser, os: e.os, count: n(e.c) })),
      keywords: await this.userKeywords(userKey, r.from, r.to, 1, 20),
    };
  }

  async userKeywords(userKey: string, from?: string, to?: string, page = 1, pageSize = 50) {
    const r = this.range(from, to);
    const size = Math.min(200, Math.max(1, pageSize));
    const rows = await this.db.all(
      `SELECT category, normalizedKeyword, MIN(displayKeyword) AS keyword, ${SUMS}, MAX(lastSearchedAt) AS lastSearch
       FROM "DailyUserKeywordSummary" WHERE userKey=? AND day BETWEEN ? AND ?
       GROUP BY category, normalizedKeyword ORDER BY total DESC, lastSearch DESC LIMIT ? OFFSET ?`,
      [userKey, r.from, r.to, size, (Math.max(1, page) - 1) * size],
    );
    return rows.map((k) => ({ category: k.category, keyword: k.keyword, lastSearch: k.lastSearch, ...counts(k) }));
  }

  // raw: มีเฉพาะช่วง retention (หลังจากนั้นเหลือแต่สถิติ)
  async userHistory(userKey: string, page = 1, pageSize = 50, kind?: string) {
    const size = Math.min(200, Math.max(1, pageSize));
    const k = kind === 'suggest' || kind === 'all' ? kind : 'search';
    const where = `userKey=?${k === 'all' ? '' : ' AND kind=?'}`;
    const params: unknown[] = k === 'all' ? [userKey] : [userKey, k];
    const [cnt] = await this.db.all<{ c: number }>(`SELECT COUNT(*) AS c FROM "SearchEvent" WHERE ${where}`, params);
    const rows = await this.db.all(
      `SELECT searchedAt, category, kind, originalQuery AS keyword, httpStatus, searchStatus, responseSize, browser, os
       FROM "SearchEvent" WHERE ${where} ORDER BY searchedAt DESC LIMIT ? OFFSET ?`,
      [...params, size, (Math.max(1, page) - 1) * size],
    );
    return { retentionDays: cfg().retentionDays, page, pageSize: size, totalRows: n(cnt?.c), rows };
  }

  async monthlyList() {
    const rows = await this.db.all(
      `SELECT month, ${SUMS}, COUNT(DISTINCT userKey) AS users FROM "MonthlyUserSummary" WHERE kind='search' GROUP BY month ORDER BY month DESC`,
    );
    return rows.map((m, i) => {
      const prev = rows[i + 1];
      const total = n(m.total);
      return {
        month: String(m.month),
        activeUsers: n(m.users),
        ...counts(m),
        change: prev && n(prev.total) ? Math.round(((total - n(prev.total)) / n(prev.total)) * 1000) / 10 : null,
      };
    });
  }

  async monthly(month: string, page = 1, pageSize = 50) {
    if (!MONTH_RE.test(month)) throw new BadRequestException('เดือนต้องเป็น YYYY-MM');
    const list = await this.monthlyList();
    const cur = list.find((m) => m.month === month);
    if (!cur) throw new NotFoundException('ไม่มีข้อมูลเดือนนี้');
    const prev = list.find((m) => m.month < month) ?? null;
    const size = Math.min(200, Math.max(1, pageSize));
    const users = await this.db.all(
      `SELECT userKey, MAX(identity) AS identity, ${SUMS}, SUM(activeDays) AS activeDays, MAX(lastSearchedAt) AS lastSearch
       FROM "MonthlyUserSummary" WHERE month=? AND kind='search' GROUP BY userKey ORDER BY total DESC LIMIT ? OFFSET ?`,
      [month, size, (Math.max(1, page) - 1) * size],
    );
    const keywords = await this.db.all(
      `SELECT category, displayKeyword AS keyword, total, success, noResult, failed, denied, unknown, uniqueUsers
       FROM "MonthlyKeywordSummary" WHERE month=? ORDER BY total DESC LIMIT 30`,
      [month],
    );
    const byCategory = await this.db.all(
      `SELECT category, MAX(kind) AS kind, ${SUMS} FROM "DailyCategorySummary" WHERE day LIKE ? GROUP BY category ORDER BY total DESC`,
      [`${month}-%`],
    );
    const daily = await this.db.all(
      `SELECT day, ${SUMS} FROM "DailyCategorySummary" WHERE kind='search' AND day LIKE ? GROUP BY day ORDER BY day`,
      [`${month}-%`],
    );
    return {
      month,
      summary: cur,
      previous: prev,
      page,
      pageSize: size,
      users: users.map((u) => ({ ...userView(u as never), activeDays: n(u.activeDays), lastSearch: u.lastSearch, ...counts(u) })),
      keywords: keywords.map((k) => ({ category: k.category, keyword: k.keyword, uniqueUsers: n(k.uniqueUsers), ...counts(k) })),
      byCategory: byCategory.map((x) => ({ category: x.category, kind: x.kind, ...counts(x) })),
      daily: daily.map((d) => ({ day: d.day, ...counts(d) })),
    };
  }

  /* ---------- CSV (บันทึก audit ทุกครั้ง) ---------- */
  async exportUsers(userId: number, from?: string, to?: string) {
    const r = this.range(from, to);
    const a = await this.audit.start({ userId, operationType: 'analytics.export', detail: `users ${r.from}..${r.to}` });
    const all: unknown[][] = [];
    for (let page = 1; ; page++) {
      const res = await this.users({ from: r.from, to: r.to, page: String(page), pageSize: '200' });
      for (const u of res.rows) {
        all.push([u.name, u.identity === 'VERIFIED' ? 'ยืนยันแล้ว' : 'ประมาณการจาก IP', u.email ?? '', u.total, u.success,
          u.noResult, u.failed, u.denied, u.suggest, u.activeDays, u.lastSearch ?? '', u.lastActive ?? '']);
      }
      if (page * 200 >= res.totalRows) break;
    }
    await this.audit.finish(a.id, 'success');
    return {
      filename: `user-activity_${r.from}_${r.to}.csv`,
      body: toCsv(['User', 'Identity', 'Email', 'Total searches', 'Success', 'No results', 'Errors', 'Denied',
        'Autocomplete', 'Active days', 'Last search (UTC)', 'Last active (UTC)'], all),
    };
  }

  async exportMonthly(userId: number, month: string) {
    const a = await this.audit.start({ userId, operationType: 'analytics.export', detail: `monthly ${month}` });
    const m = await this.monthly(month, 1, 200);
    const rows: unknown[][] = [
      ['summary', month, '', m.summary.total, m.summary.success, m.summary.noResult, m.summary.failed, m.summary.denied, m.summary.activeUsers],
    ];
    for (const c of m.byCategory) rows.push(['category', c.category, '', c.total, c.success, c.noResult, c.failed, c.denied, '']);
    for (const u of m.users) rows.push(['user', u.name, u.identity, u.total, u.success, u.noResult, u.failed, u.denied, u.activeDays]);
    for (const k of m.keywords) rows.push(['keyword', k.keyword, k.category, k.total, k.success, k.noResult, k.failed, k.denied, k.uniqueUsers]);
    await this.audit.finish(a.id, 'success');
    return {
      filename: `search-monthly_${month}.csv`,
      body: toCsv(['Section', 'Name', 'Detail', 'Total', 'Success', 'No results', 'Errors', 'Denied', 'Users / active days'], rows),
    };
  }
}
