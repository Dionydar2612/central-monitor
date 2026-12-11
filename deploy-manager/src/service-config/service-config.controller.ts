import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AddConfigFileDto } from './dto/add-config-file.dto';
import { BackupPathDto } from './dto/backup-path.dto';
import { RestoreBackupDto } from './dto/restore-backup.dto';
import { UpdateFileContentDto } from './dto/update-file-content.dto';
import { ServiceConfigService } from './service-config.service';
import { Page } from '../auth/decorators/page.decorator';

@Page('config-files', 'containers')
@Controller('service-configs')
export class ServiceConfigController {
  constructor(private serviceConfigService: ServiceConfigService) {}

  @Page('config-files')
  @Get(':targetId')
  listForTarget(@Param('targetId') targetId: string) {
    return this.serviceConfigService.listForTarget(Number(targetId));
  }

  // ดึงรายการไฟล์ config จาก compose ของเครื่อง (เครื่องซิงก์จาก Central Monitor)
  @Page('config-files')
  @Post(':targetId/import-compose')
  importCompose(@CurrentUser() user: any, @Param('targetId') targetId: string) {
    return this.serviceConfigService.importFromCompose(user, Number(targetId));
  }

  @Get(':targetId/:serviceName')
  get(@Param('targetId') targetId: string, @Param('serviceName') serviceName: string) {
    return this.serviceConfigService.get(Number(targetId), serviceName);
  }

  @Page('config-files')
  @Post(':targetId/:serviceName/files')
  addFile(
    @Param('targetId') targetId: string,
    @Param('serviceName') serviceName: string,
    @Body() dto: AddConfigFileDto,
  ) {
    return this.serviceConfigService.addFile(Number(targetId), serviceName, dto.label, dto.filePath);
  }

  @Page('config-files')
  @Delete(':targetId/:serviceName/files/:label')
  removeFile(
    @Param('targetId') targetId: string,
    @Param('serviceName') serviceName: string,
    @Param('label') label: string,
  ) {
    return this.serviceConfigService.removeFile(Number(targetId), serviceName, label);
  }

  @Get(':targetId/:serviceName/files/:label/content')
  readContent(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Param('serviceName') serviceName: string,
    @Param('label') label: string,
  ) {
    return this.serviceConfigService.readFileContent(
      user.sub,
      Number(targetId),
      serviceName,
      label,
    );
  }

  @Post(':targetId/:serviceName/files/:label/content')
  writeContent(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Param('serviceName') serviceName: string,
    @Param('label') label: string,
    @Body() dto: UpdateFileContentDto,
  ) {
    return this.serviceConfigService.writeFileContent(
      user.sub,
      Number(targetId),
      serviceName,
      label,
      dto.content,
      dto.cmTicket,
    );
  }

  @Get(':targetId/:serviceName/files/:label/backups')
  listBackups(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Param('serviceName') serviceName: string,
    @Param('label') label: string,
  ) {
    return this.serviceConfigService.listBackups(user.sub, Number(targetId), serviceName, label);
  }

  @Post(':targetId/:serviceName/files/:label/backups/preview')
  previewBackup(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Param('serviceName') serviceName: string,
    @Param('label') label: string,
    @Body() dto: BackupPathDto,
  ) {
    return this.serviceConfigService.previewBackup(
      user.sub,
      Number(targetId),
      serviceName,
      label,
      dto.backupPath,
    );
  }

  @Post(':targetId/:serviceName/files/:label/backups/delete')
  deleteBackup(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Param('serviceName') serviceName: string,
    @Param('label') label: string,
    @Body() dto: BackupPathDto,
  ) {
    return this.serviceConfigService.deleteBackup(
      user.sub,
      Number(targetId),
      serviceName,
      label,
      dto.backupPath,
    );
  }

  @Post(':targetId/:serviceName/files/:label/restore')
  restore(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Param('serviceName') serviceName: string,
    @Param('label') label: string,
    @Body() dto: RestoreBackupDto,
  ) {
    return this.serviceConfigService.restoreBackup(
      user.sub,
      Number(targetId),
      serviceName,
      label,
      dto.backupPath,
      dto.cmTicket,
    );
  }
}
