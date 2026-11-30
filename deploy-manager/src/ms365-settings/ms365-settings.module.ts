import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { Ms365SettingsController } from './ms365-settings.controller';
import { Ms365SettingsService } from './ms365-settings.service';

@Module({
  imports: [PrismaModule],
  controllers: [Ms365SettingsController],
  providers: [Ms365SettingsService],
})
export class Ms365SettingsModule {}
