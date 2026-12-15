import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Page } from '../auth/decorators/page.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CmTicketDto } from '../service-control/dto/service.dto';
import { UpsertScriptDto } from './dto/script.dto';
import { ScriptRunnerService } from './script-runner.service';

// Script Runner: Staff / Admin กดรัน script ที่ admin ลงทะเบียน (รับแค่ id + CM ticket ไม่รับ parameter)
@Page('scripts')
@Controller()
export class ScriptRunnerController {
  constructor(private svc: ScriptRunnerService) {}

  @Get('targets/:targetId/scripts')
  list(@CurrentUser() user: any, @Param('targetId', ParseIntPipe) targetId: number) {
    return this.svc.list(user, targetId);
  }

  @Post('scripts/:id/run')
  run(@CurrentUser() user: any, @Param('id', ParseIntPipe) id: number, @Body() dto: CmTicketDto) {
    return this.svc.run(user, id, dto.cmTicket.trim());
  }

  @Get('script-jobs/:id')
  job(@CurrentUser() user: any, @Param('id', ParseIntPipe) id: number) {
    return this.svc.job(user, id);
  }

  @Get('scripts/:id/jobs')
  jobs(@CurrentUser() user: any, @Param('id', ParseIntPipe) id: number) {
    return this.svc.jobs(user, id);
  }

  @Roles('ADMIN')
  @Post('targets/:targetId/scripts')
  create(@CurrentUser() user: any, @Param('targetId', ParseIntPipe) targetId: number, @Body() dto: UpsertScriptDto) {
    return this.svc.create(user, targetId, dto);
  }

  @Roles('ADMIN')
  @Put('scripts/:id')
  update(@CurrentUser() user: any, @Param('id', ParseIntPipe) id: number, @Body() dto: UpsertScriptDto) {
    return this.svc.update(user, id, dto);
  }

  @Roles('ADMIN')
  @Delete('scripts/:id')
  remove(@CurrentUser() user: any, @Param('id', ParseIntPipe) id: number) {
    return this.svc.remove(user, id);
  }
}
