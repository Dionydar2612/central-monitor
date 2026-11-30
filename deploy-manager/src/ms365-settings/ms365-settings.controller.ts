import { Body, Controller, Get, Patch } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { UpdateMs365SettingsDto } from './dto/update-ms365-settings.dto';
import { Ms365SettingsService } from './ms365-settings.service';

@Controller('ms365-settings')
@Roles('ADMIN')
export class Ms365SettingsController {
  constructor(private ms365SettingsService: Ms365SettingsService) {}

  @Get()
  get() {
    return this.ms365SettingsService.get();
  }

  @Patch()
  update(@Body() dto: UpdateMs365SettingsDto) {
    return this.ms365SettingsService.update(dto);
  }
}
