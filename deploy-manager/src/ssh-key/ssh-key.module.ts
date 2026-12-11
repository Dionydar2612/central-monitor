import { Module } from '@nestjs/common';
import { SshKeyController } from './ssh-key.controller';
import { SshKeyService } from './ssh-key.service';
import { SshExecService } from '../terminal/ssh-exec.service';

@Module({
  controllers: [SshKeyController],
  providers: [SshKeyService, SshExecService],
  exports: [SshKeyService],
})
export class SshKeyModule {}
