import { Controller, Get, Query } from '@nestjs/common';
import { AuditService } from './audit.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Page } from '../auth/decorators/page.decorator';

@Page('audit-log')
@Controller('audit-logs')
export class AuditController {
  constructor(private auditService: AuditService) {}

  @Get()
  async list(@CurrentUser() user: any, @Query('targetId') targetId?: string, @Query('operationType') operationType?: string) {
    const rows = await this.auditService.list({
      targetId: targetId ? Number(targetId) : undefined,
      operationType,
    });
    // ผู้ใช้ที่ถูกจำกัดเครื่อง: เห็นเฉพาะงานของเครื่องที่ได้รับสิทธิ์ (+ งานที่ไม่ผูกเครื่อง)
    if (user?.role === 'ADMIN' || !Array.isArray(user?.machines)) return rows;
    return rows.filter((r) => !r.targetName || user.machines.includes(r.targetName));
  }
}
