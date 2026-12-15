import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { SshExecService } from '../terminal/ssh-exec.service';
import { SshKeyController } from './ssh-key.controller';
import { SshKeyService } from './ssh-key.service';

@Module({
  imports: [AuditModule],
  controllers: [SshKeyController],
  providers: [SshKeyService, SshExecService],
  exports: [SshKeyService],
})
export class SshKeyModule {}
