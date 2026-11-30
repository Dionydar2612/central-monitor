import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import { SshKeyModule } from '../ssh-key/ssh-key.module';
import { SshExecService } from '../terminal/ssh-exec.service';
import { DockerImageController } from './docker-image.controller';
import { DockerImageService } from './docker-image.service';

@Module({
  imports: [PrismaModule, SshKeyModule, AuditModule],
  controllers: [DockerImageController],
  providers: [DockerImageService, SshExecService],
})
export class DockerImageModule {}
