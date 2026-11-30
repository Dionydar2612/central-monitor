import { Controller, Get, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuditService } from './audit.service';

@Controller('audit-logs')
export class AuditController {
  constructor(private auditService: AuditService) {}

  @Roles('ADMIN')
  @Get()
  list(@Query('targetId') targetId?: string, @Query('operationType') operationType?: string) {
    return this.auditService.list({
      targetId: targetId ? Number(targetId) : undefined,
      operationType,
    });
  }
}
