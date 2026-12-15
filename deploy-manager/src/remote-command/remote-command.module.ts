import { Module } from '@nestjs/common';
import { SshKeyModule } from '../ssh-key/ssh-key.module';
import { SshExecService } from '../terminal/ssh-exec.service';
import { ActionLockService } from './action-lock.service';
import { RemoteCommandService } from './remote-command.service';

@Module({
  imports: [SshKeyModule],
  providers: [RemoteCommandService, SshExecService, ActionLockService],
  exports: [RemoteCommandService, ActionLockService, SshExecService],
})
export class RemoteCommandModule {}
