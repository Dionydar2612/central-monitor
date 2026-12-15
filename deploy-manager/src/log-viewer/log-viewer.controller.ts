import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { UpsertLogFolderDto } from './dto/upsert-log-folder.dto';
import { LogViewerService } from './log-viewer.service';
import { Page } from '../auth/decorators/page.decorator';

@Page('log-folders', 'error-logs')
@Controller('log-folders')
export class LogViewerController {
  constructor(private logViewerService: LogViewerService) {}

  @Page('log-folders')
  @Get('browse/:targetId')
  browse(@CurrentUser() user: any, @Param('targetId') targetId: string, @Query('path') path?: string) {
    return this.logViewerService.browse(user.sub, Number(targetId), path);
  }

  @Get(':targetId')
  listForTarget(@Param('targetId') targetId: string) {
    return this.logViewerService.listFoldersForTarget(Number(targetId));
  }

  @Page('log-folders')
  @Post(':targetId')
  upsert(@CurrentUser() user: any, @Param('targetId') targetId: string, @Body() dto: UpsertLogFolderDto) {
    return this.logViewerService.upsertFolder(
      user.sub,
      Number(targetId),
      dto.label,
      dto.folderPath,
      dto.filenamePattern,
    );
  }

  @Page('log-folders')
  @Delete(':targetId/:label')
  remove(@CurrentUser() user: any, @Param('targetId') targetId: string, @Param('label') label: string) {
    return this.logViewerService.removeFolder(user.sub, Number(targetId), label);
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
