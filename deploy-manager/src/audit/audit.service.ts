import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

// ประเภทในหน้า Audit Log
export const AUDIT_CATEGORIES: Record<string, { label: string; prefixes: string[] }> = {
  file: {
    label: 'การแก้ไขไฟล์',
    prefixes: ['compose.write', 'compose.restore', 'compose.backup.', 'config.write', 'config.restore', 'config.backup.', 'config.file.'],
  },
  settings: {
    label: 'การตั้งค่า',
    prefixes: ['target.', 'logfolder.', 'buildprofile.', 'service.config.', 'script.config.', 'sshkey.'],
  },
  operation: {
    label: 'การสั่งงาน',
    prefixes: ['compose.up', 'compose.down', 'service.start', 'service.stop', 'service.restart', 'script.run', 'build.', 'image.', 'docker.'],
  },
};

export interface AuditQuery {
  targetId?: number;
  operationType?: string;
  category?: string;
  user?: string;
  q?: string;
  from?: string; // YYYY-MM-DD เวลาไทย
  to?: string;
  result?: string;
  skip?: number;
  take?: number;
  machines?: string[] | null; // ผู้ใช้ที่ถูกจำกัดเครื่อง
}

// วันที่ (เวลาไทย UTC+7) -> ช่วงเวลา
function thaiDay(d: string, end: boolean): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const t = new Date(`${d}T00:00:00+07:00`);
  if (isNaN(t.getTime())) return null;
  return end ? new Date(t.getTime() + 86_400_000) : t;
}

interface StartParams {
  userId: number;
  operationType: string;
  targetId?: number;
  targetName?: string;
  detail?: string;
  cmTicket?: string;
}

@Injectable()
export class AuditService {
  constructor(private prisma: PrismaService) {}

  async start(params: StartParams) {
    const user = await this.prisma.user.findUnique({ where: { id: params.userId } });
    return this.prisma.auditLog.create({
      data: {
        userId: params.userId,
        userEmail: user?.email ?? 'unknown',
        authProvider: user?.authProvider ?? 'LOCAL',
        operationType: params.operationType,
        targetId: params.targetId,
        targetName: params.targetName,
        detail: params.detail,
        cmTicket: params.cmTicket,
        result: 'running',
      },
    });
  }

  async finish(id: number, result: 'success' | 'failed', errorSummary?: string, detail?: string) {
    const row = await this.prisma.auditLog.update({
      where: { id },
      data: {
        result,
        errorSummary: errorSummary ? errorSummary.slice(0, 2000) : null,
        finishedAt: new Date(),
        ...(detail !== undefined ? { detail } : {}),
      },
    });
    this.forwardToCentral(row).catch(() => undefined);
  }

  // ส่งต่อไป Activity log ของ Central Monitor (+ แจ้ง Teams เมื่อ failed ตามที่ตั้งใน Central)
  // ไม่รอผล / ไม่ทำให้งานหลักล้มถ้า Central ไม่ตอบ
  private async forwardToCentral(row: {
    userId: number;
    userEmail: string;
    operationType: string;
    targetName: string | null;
    detail: string | null;
    cmTicket: string | null;
    result: string;
    errorSummary: string | null;
  }) {
    const url = process.env.CENTRAL_API_URL;
    const token = process.env.CENTRAL_API_TOKEN;
    if (!url || !token) return;
    // ชื่อผู้ใช้เดียวกับ Central (ผู้ใช้ที่ผูกแล้ว) ไม่งั้นใช้อีเมล
    const u = await this.prisma.user.findUnique({ where: { id: row.userId } }).catch(() => null);
    fetch(`${url.replace(/\/$/, '')}/api/internal/deploy-event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Central-Token': token },
      body: JSON.stringify({
        user: u?.centralUsername || row.userEmail,
        action: row.operationType,
        target: row.targetName,
        ok: row.result === 'success',
        detail: row.detail,
        error: row.errorSummary,
        cm_ticket: row.cmTicket,
      }),
      signal: AbortSignal.timeout(10000),
    }).catch(() => undefined);
  }

  // Wraps an action: creates a "running" audit row, runs fn(), marks the row
  // success/failed based on whether fn() threw, and rethrows on failure so
  // callers keep their normal error handling.
  //   fn ได้ ctx.setDetail() : เปลี่ยนรายละเอียดตอนจบ (เช่น path / backup / sha256 ที่รู้หลังทำงานแล้ว) ทั้งกรณีสำเร็จและล้ม
  async wrap<T>(params: StartParams, fn: (ctx: { setDetail: (d: string) => void }) => Promise<T>): Promise<T> {
    const entry = await this.start(params);
    let detail: string | undefined;
    const ctx = { setDetail: (d: string) => (detail = d) };
    try {
      const result = await fn(ctx);
      await this.finish(entry.id, 'success', undefined, detail);
      return result;
    } catch (e) {
      await this.finish(entry.id, 'failed', e instanceof Error ? e.message : String(e), detail);
      throw e;
    }
  }

  private where(f: AuditQuery): Prisma.AuditLogWhereInput {
    const and: Prisma.AuditLogWhereInput[] = [];
    if (f.targetId) and.push({ targetId: f.targetId });
    if (f.operationType) and.push({ operationType: f.operationType });
    if (f.result) and.push({ result: f.result });
    const cat = f.category ? AUDIT_CATEGORIES[f.category] : undefined;
    if (cat) and.push({ OR: cat.prefixes.map((p) => ({ operationType: { startsWith: p } })) });
    if (f.user) and.push({ userEmail: { contains: f.user } });
    if (f.q) and.push({ OR: [{ detail: { contains: f.q } }, { cmTicket: { contains: f.q } }, { errorSummary: { contains: f.q } }, { targetName: { contains: f.q } }] });
    const from = f.from ? thaiDay(f.from, false) : null;
    const to = f.to ? thaiDay(f.to, true) : null;
    if (from || to) and.push({ startedAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } });
    // ผู้ใช้ที่ถูกจำกัดเครื่อง: เห็นเฉพาะงานของเครื่องที่ได้รับสิทธิ์ (+ งานที่ไม่ผูกเครื่อง)
    if (Array.isArray(f.machines)) and.push({ OR: [{ targetName: null }, { targetName: { in: f.machines } }] });
    return and.length ? { AND: and } : {};
  }

  async list(f: AuditQuery) {
    const take = Math.min(Math.max(f.take ?? 100, 1), 500);
    const skip = Math.max(f.skip ?? 0, 0);
    const where = this.where(f);
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({ where, orderBy: { startedAt: 'desc' }, skip, take }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { items, total, skip, take };
  }

  // รายการ operation ทั้งหมดในฐานข้อมูล (ไม่ใช่เฉพาะที่แสดงในหน้า)
  async operationTypes() {
    const rows = await this.prisma.auditLog.findMany({ distinct: ['operationType'], select: { operationType: true }, orderBy: { operationType: 'asc' } });
    return {
      operations: rows.map((r) => r.operationType),
      categories: Object.entries(AUDIT_CATEGORIES).map(([key, v]) => ({ key, label: v.label })),
    };
  }

  // CSV ตามตัวกรอง (สูงสุด 10,000 รายการ) UTF-8 + BOM เปิดใน Excel ภาษาไทยได้
  async csv(f: AuditQuery): Promise<string> {
    const rows = await this.prisma.auditLog.findMany({ where: this.where(f), orderBy: { startedAt: 'desc' }, take: 10_000 });
    const th = (d: Date | null) =>
      d ? new Date(d.getTime() + 7 * 3600_000).toISOString().replace('T', ' ').slice(0, 19) : '';
    const cell = (v: unknown) => {
      const t = v === null || v === undefined ? '' : String(v);
      return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const head = ['id', 'เวลาเริ่ม (ไทย)', 'เวลาจบ (ไทย)', 'ผู้ทำรายการ', 'operation', 'เครื่อง', 'CM ticket', 'ผล', 'รายละเอียด', 'error'];
    const lines = rows.map((r) =>
      [r.id, th(r.startedAt), th(r.finishedAt), r.userEmail, r.operationType, r.targetName, r.cmTicket, r.result, r.detail, r.errorSummary]
        .map(cell)
        .join(','),
    );
    return '\ufeff' + [head.join(','), ...lines].join('\r\n') + '\r\n';
  }
}
