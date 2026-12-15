import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import * as os from 'os';
import * as path from 'path';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { BuildService } from './build.service';
import { IMPORT_MAX_MB, ImageImportService } from './image-import.service';
import { Page } from '../auth/decorators/page.decorator';

// ไฟล์ import เขียนลงดิสก์ระหว่างอัปโหลด (ไม่โหลดทั้งไฟล์เข้าหน่วยความจำ)
const IMPORT_TMP = process.env.IMAGE_IMPORT_TMP || path.join(os.tmpdir(), 'idm-import-uploads');

@Page('build')
@Controller('builds')
export class BuildController {
  constructor(
    private buildService: BuildService,
    private importService: ImageImportService,
  ) {}

  @Get(':targetId')
  listForTarget(@Param('targetId') targetId: string) {
    return this.buildService.listJobsForTarget(Number(targetId));
  }

  // ขนาดไฟล์ import สูงสุด (IMAGE_IMPORT_MAX_MB)
  @Get('import/limits')
  importLimits() {
    return { maxMb: IMPORT_MAX_MB };
  }

  @Get(':targetId/:jobId')
  getJob(@Param('targetId') targetId: string, @Param('jobId') jobId: string) {
    return this.buildService.getJob(Number(jobId)).then((j) => {
      if (j && j.targetId !== Number(targetId)) throw new BadRequestException('job ไม่ใช่ของเครื่องนี้');
      return j;
    });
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

  // Import image สำเร็จรูป (ไฟล์จาก docker save .tar / .tar.gz / .tgz ที่มี image เดียว)
  @Post(':targetId/import')
  @UseInterceptors(
    // dest = multer เขียนลงดิสก์ (ชื่อสุ่ม) ไม่เก็บทั้งไฟล์ในหน่วยความจำ
    FileInterceptor('image', { dest: IMPORT_TMP, limits: { fileSize: IMPORT_MAX_MB * 1024 * 1024 } }),
  )
  startImport(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Body('tag') tag: string,
    @Body('buildProfileId') buildProfileId: string,
    @Body('cmTicket') cmTicket: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.importService.start(user, Number(targetId), Number(buildProfileId), tag, file, cmTicket);
  }
}
