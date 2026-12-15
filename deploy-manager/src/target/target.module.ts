import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { SshKeyModule } from '../ssh-key/ssh-key.module';
import { SshExecService } from '../terminal/ssh-exec.service';
import { TargetController } from './target.controller';
import { TargetService } from './target.service';

@Module({
  imports: [SshKeyModule, AuditModule],
  controllers: [TargetController],
  providers: [TargetService, SshExecService],
  exports: [TargetService],
})
export class TargetModule {}
