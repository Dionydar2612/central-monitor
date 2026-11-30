import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import { SystemBackupController } from './system-backup.controller';
import { SystemBackupService } from './system-backup.service';

@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [SystemBackupController],
  providers: [SystemBackupService],
})
export class SystemBackupModule {}
