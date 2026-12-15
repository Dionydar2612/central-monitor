import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import { BuildProfileController } from './build-profile.controller';
import { BuildProfileService } from './build-profile.service';

@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [BuildProfileController],
  providers: [BuildProfileService],
  exports: [BuildProfileService],
})
export class BuildProfileModule {}
