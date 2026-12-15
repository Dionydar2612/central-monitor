import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { RemoteCommandModule } from '../remote-command/remote-command.module';
import { ScriptRunnerController } from './script-runner.controller';
import { ScriptRunnerService } from './script-runner.service';

@Module({
  imports: [AuditModule, RemoteCommandModule],
  controllers: [ScriptRunnerController],
  providers: [ScriptRunnerService],
})
export class ScriptRunnerModule {}
