import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ComposeEditorService } from './compose-editor.service';
import { BackupPathDto } from './dto/backup-path.dto';
import { RestoreBackupDto } from './dto/restore-backup.dto';
import { UpdateContentDto } from './dto/update-content.dto';
import { Page } from '../auth/decorators/page.decorator';

@Page('containers', 'config-files')
@Controller('compose-editor')
export class ComposeEditorController {
  constructor(private composeEditorService: ComposeEditorService) {}

  @Get(':targetId/content')
  readContent(@CurrentUser() user: any, @Param('targetId') targetId: string) {
    return this.composeEditorService.readContent(user.sub, Number(targetId));
  }

  @Post(':targetId/content')
  writeContent(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Body() dto: UpdateContentDto,
  ) {
    return this.composeEditorService.writeContent(
      user.sub,
      Number(targetId),
      dto.content,
      dto.cmTicket,
    );
  }

  @Get(':targetId/backups')
  listBackups(@CurrentUser() user: any, @Param('targetId') targetId: string) {
    return this.composeEditorService.listBackups(user.sub, Number(targetId));
  }

  @Post(':targetId/backups/preview')
  previewBackup(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Body() dto: BackupPathDto,
  ) {
    return this.composeEditorService.previewBackup(user.sub, Number(targetId), dto.backupPath);
  }

  @Post(':targetId/backups/restore')
  restoreBackup(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Body() dto: RestoreBackupDto,
  ) {
    return this.composeEditorService.restoreBackup(
      user.sub,
      Number(targetId),
      dto.backupPath,
      dto.cmTicket,
    );
  }

  @Post(':targetId/backups/delete')
  deleteBackup(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Body() dto: BackupPathDto,
  ) {
    return this.composeEditorService.deleteBackup(user.sub, Number(targetId), dto.backupPath);
  }
}
