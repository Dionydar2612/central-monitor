import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import { SshKeyModule } from '../ssh-key/ssh-key.module';
import { SshExecService } from '../terminal/ssh-exec.service';
import { ComposeEditorController } from './compose-editor.controller';
import { ComposeEditorService } from './compose-editor.service';

@Module({
  imports: [PrismaModule, SshKeyModule, AuditModule],
  controllers: [ComposeEditorController],
  providers: [ComposeEditorService, SshExecService],
})
export class ComposeEditorModule {}
