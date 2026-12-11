import { Controller, Get, Query } from '@nestjs/common';
import { AuditService } from './audit.service';
import { Page } from '../auth/decorators/page.decorator';

@Page('audit-log')
@Controller('audit-logs')
export class AuditController {
  constructor(private auditService: AuditService) {}

  @Get()
  list(@Query('targetId') targetId?: string, @Query('operationType') operationType?: string) {
    return this.auditService.list({
      targetId: targetId ? Number(targetId) : undefined,
      operationType,
    });
  }
}
