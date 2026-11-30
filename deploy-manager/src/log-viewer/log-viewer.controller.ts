import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { UpsertLogFolderDto } from './dto/upsert-log-folder.dto';
import { LogViewerService } from './log-viewer.service';

@Controller('log-folders')
export class LogViewerController {
  constructor(private logViewerService: LogViewerService) {}

  @Get(':targetId')
  listForTarget(@Param('targetId') targetId: string) {
    return this.logViewerService.listFoldersForTarget(Number(targetId));
  }

  @Roles('ADMIN')
  @Post(':targetId')
  upsert(@Param('targetId') targetId: string, @Body() dto: UpsertLogFolderDto) {
    return this.logViewerService.upsertFolder(
      Number(targetId),
      dto.label,
      dto.folderPath,
      dto.filenamePattern,
    );
  }

  @Roles('ADMIN')
  @Delete(':targetId/:label')
  remove(@Param('targetId') targetId: string, @Param('label') label: string) {
    return this.logViewerService.removeFolder(Number(targetId), label);
  }

  @Get(':targetId/:label/files')
  listFiles(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Param('label') label: string,
  ) {
    return this.logViewerService.listFiles(user.sub, Number(targetId), label);
  }

  @Get(':targetId/:label/files/:filename/tail')
  tailFile(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Param('label') label: string,
    @Param('filename') filename: string,
    @Query('lines') lines?: string,
  ) {
    return this.logViewerService.tailFile(
      user.sub,
      Number(targetId),
      label,
      filename,
      lines ? Number(lines) : 500,
    );
  }
}
