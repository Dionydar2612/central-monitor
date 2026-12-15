import { Controller, Get, Header, Query, StreamableFile } from '@nestjs/common';
import { AuditQuery, AuditService } from './audit.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Page } from '../auth/decorators/page.decorator';

@Page('audit-log')
@Controller('audit-logs')
export class AuditController {
  constructor(private auditService: AuditService) {}

  private query(user: any, q: Record<string, string | undefined>): AuditQuery {
    return {
      targetId: q.targetId ? Number(q.targetId) : undefined,
      operationType: q.operationType || undefined,
      category: q.category || undefined,
      user: q.user?.trim() || undefined,
      q: q.q?.trim() || undefined,
      from: q.from || undefined,
      to: q.to || undefined,
      result: q.result || undefined,
      skip: q.skip ? Number(q.skip) : undefined,
      take: q.take ? Number(q.take) : undefined,
      machines: user?.role === 'ADMIN' || !Array.isArray(user?.machines) ? null : user.machines,
    };
  }

  // { items, total, skip, take } · กรอง: category, operationType, targetId, user, q, from, to (YYYY-MM-DD เวลาไทย), result
  @Get()
  list(@CurrentUser() user: any, @Query() q: Record<string, string>) {
    return this.auditService.list(this.query(user, q));
  }

  @Get('operation-types')
  operationTypes() {
    return this.auditService.operationTypes();
  }

  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="audit-log.csv"')
  async exportCsv(@CurrentUser() user: any, @Query() q: Record<string, string>) {
    return new StreamableFile(Buffer.from(await this.auditService.csv(this.query(user, q)), 'utf8'));
  }
}
