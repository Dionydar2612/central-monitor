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
    await this.prisma.auditLog.update({
      where: { id },
      data: {
        result,
        errorSummary: errorSummary ? errorSummary.slice(0, 2000) : null,
        finishedAt: new Date(),
      },
    });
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
