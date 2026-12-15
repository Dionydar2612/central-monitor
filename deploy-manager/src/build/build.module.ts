import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RemoteCommandModule } from '../remote-command/remote-command.module';
import { SshKeyModule } from '../ssh-key/ssh-key.module';
import { SshExecService } from '../terminal/ssh-exec.service';
import { BuildController } from './build.controller';
import { BuildLockService } from './build-lock.service';
import { BuildService } from './build.service';
import { ImageImportService } from './image-import.service';

@Module({
  imports: [PrismaModule, SshKeyModule, AuditModule, RemoteCommandModule],
  controllers: [BuildController],
  providers: [BuildService, BuildLockService, SshExecService, ImageImportService],
})
export class BuildModule {}
