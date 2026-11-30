import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { SshKeyModule } from '../ssh-key/ssh-key.module';
import { SshExecService } from '../terminal/ssh-exec.service';
import { LogViewerController } from './log-viewer.controller';
import { LogViewerService } from './log-viewer.service';

@Module({
  imports: [PrismaModule, SshKeyModule],
  controllers: [LogViewerController],
  providers: [LogViewerService, SshExecService],
})
export class LogViewerModule {}
