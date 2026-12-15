import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import { SshKeyModule } from '../ssh-key/ssh-key.module';
import { SshExecService } from '../terminal/ssh-exec.service';
import { LogViewerController } from './log-viewer.controller';
import { LogViewerService } from './log-viewer.service';

@Module({
  imports: [PrismaModule, SshKeyModule, AuditModule],
  controllers: [LogViewerController],
  providers: [LogViewerService, SshExecService],
})
export class LogViewerModule {}
