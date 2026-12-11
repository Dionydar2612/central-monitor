import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { BuildService } from './build.service';
import { Page } from '../auth/decorators/page.decorator';

@Page('build')
@Controller('builds')
export class BuildController {
  constructor(private buildService: BuildService) {}

  @Get(':targetId')
  listForTarget(@Param('targetId') targetId: string) {
    return this.buildService.listJobsForTarget(Number(targetId));
  }

  @Get(':targetId/:jobId')
  getJob(@Param('jobId') jobId: string) {
    return this.buildService.getJob(Number(jobId));
  }

  @Post(':targetId')
  @UseInterceptors(FileInterceptor('source', { limits: { fileSize: 300 * 1024 * 1024 } }))
  startBuild(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Body('tag') tag: string,
    @Body('buildProfileId') buildProfileId: string,
    @Body('cmTicket') cmTicket: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.buildService.startBuild(
      user.sub,
      Number(targetId),
      Number(buildProfileId),
      tag,
      file,
      cmTicket,
    );
  }
}
