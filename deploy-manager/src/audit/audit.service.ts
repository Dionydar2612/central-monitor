import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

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

  async finish(id: number, result: 'success' | 'failed', errorSummary?: string) {
    const row = await this.prisma.auditLog.update({
      where: { id },
      data: {
        result,
        errorSummary: errorSummary ? errorSummary.slice(0, 2000) : null,
        finishedAt: new Date(),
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
  async wrap<T>(params: StartParams, fn: () => Promise<T>): Promise<T> {
    const entry = await this.start(params);
    try {
      const result = await fn();
      await this.finish(entry.id, 'success');
      return result;
    } catch (e) {
      await this.finish(entry.id, 'failed', e instanceof Error ? e.message : String(e));
      throw e;
    }
  }

  list(filter: { targetId?: number; operationType?: string; take?: number }) {
    return this.prisma.auditLog.findMany({
      where: {
        ...(filter.targetId ? { targetId: filter.targetId } : {}),
        ...(filter.operationType ? { operationType: filter.operationType } : {}),
      },
      orderBy: { startedAt: 'desc' },
      take: filter.take ?? 200,
    });
  }
}
