import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Page } from '../auth/decorators/page.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CmTicketDto, UpsertManagedServiceDto } from './dto/service.dto';
import { ServiceControlService } from './service-control.service';

// Service Control: Staff / Admin สั่ง start / stop / restart ตามคำสั่งที่ admin ตั้ง (รับแค่ id + CM ticket)
@Page('services')
@Controller()
export class ServiceControlController {
  constructor(private svc: ServiceControlService) {}

  @Get('targets/:targetId/services')
  list(@CurrentUser() user: any, @Param('targetId', ParseIntPipe) targetId: number) {
    return this.svc.list(user, targetId);
  }

  @Get('targets/:targetId/services/status')
  status(@CurrentUser() user: any, @Param('targetId', ParseIntPipe) targetId: number) {
    return this.svc.status(user, targetId);
  }

  @Post('services/:id/start')
  start(@CurrentUser() user: any, @Param('id', ParseIntPipe) id: number, @Body() dto: CmTicketDto) {
    return this.svc.action(user, id, 'start', dto.cmTicket.trim());
  }

  @Post('services/:id/stop')
  stop(@CurrentUser() user: any, @Param('id', ParseIntPipe) id: number, @Body() dto: CmTicketDto) {
    return this.svc.action(user, id, 'stop', dto.cmTicket.trim());
  }

  @Post('services/:id/restart')
  restart(@CurrentUser() user: any, @Param('id', ParseIntPipe) id: number, @Body() dto: CmTicketDto) {
    return this.svc.action(user, id, 'restart', dto.cmTicket.trim());
  }

  @Roles('ADMIN')
  @Post('targets/:targetId/services')
  create(@CurrentUser() user: any, @Param('targetId', ParseIntPipe) targetId: number, @Body() dto: UpsertManagedServiceDto) {
    return this.svc.create(user, targetId, dto);
  }

  @Roles('ADMIN')
  @Put('services/:id')
  update(@CurrentUser() user: any, @Param('id', ParseIntPipe) id: number, @Body() dto: UpsertManagedServiceDto) {
    return this.svc.update(user, id, dto);
  }

  @Roles('ADMIN')
  @Delete('services/:id')
  remove(@CurrentUser() user: any, @Param('id', ParseIntPipe) id: number) {
    return this.svc.remove(user, id);
  }
}
