import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { BuildProfileController } from './build-profile.controller';
import { BuildProfileService } from './build-profile.service';

@Module({
  imports: [PrismaModule],
  controllers: [BuildProfileController],
  providers: [BuildProfileService],
  exports: [BuildProfileService],
})
export class BuildProfileModule {}
