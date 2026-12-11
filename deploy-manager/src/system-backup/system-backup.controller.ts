import { Body, Controller, Delete, Get, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CreateBackupDto } from './dto/create-backup.dto';
import { DeleteSystemBackupDto } from './dto/delete-backup.dto';
import { RestoreSystemBackupDto } from './dto/restore-backup.dto';
import { SystemBackupService } from './system-backup.service';
import { Page } from '../auth/decorators/page.decorator';

@Page('system-backup')
@Controller('system-backup')
export class SystemBackupController {
  constructor(private systemBackupService: SystemBackupService) {}

  @Get()
  list() {
    return this.systemBackupService.list();
  }

  @Post()
  create(@CurrentUser() user: any, @Body() dto: CreateBackupDto) {
    return this.systemBackupService.createBackup(user.sub, dto.label);
  }

  @Post('restore')
  restore(@CurrentUser() user: any, @Body() dto: RestoreSystemBackupDto) {
    return this.systemBackupService.restore(user.sub, dto.fileName, dto.cmTicket);
  }

  @Delete()
  delete(@Body() dto: DeleteSystemBackupDto) {
    return this.systemBackupService.deleteBackup(dto.fileName);
  }
}
