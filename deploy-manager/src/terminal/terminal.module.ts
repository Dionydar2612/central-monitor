import { Module } from '@nestjs/common';
import { SshKeyModule } from '../ssh-key/ssh-key.module';
import { SshExecService } from './ssh-exec.service';
import { TerminalController } from './terminal.controller';

@Module({
  imports: [SshKeyModule],
  controllers: [TerminalController],
  providers: [SshExecService],
})
export class TerminalModule {}
