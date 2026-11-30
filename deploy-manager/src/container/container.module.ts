import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import { SshKeyModule } from '../ssh-key/ssh-key.module';
import { SshExecService } from '../terminal/ssh-exec.service';
import { ContainerController } from './container.controller';
import { ContainerLockService } from './container-lock.service';
import { ContainerService } from './container.service';

@Module({
  imports: [PrismaModule, SshKeyModule, AuditModule],
  controllers: [ContainerController],
  providers: [ContainerService, ContainerLockService, SshExecService],
})
export class ContainerModule {}
