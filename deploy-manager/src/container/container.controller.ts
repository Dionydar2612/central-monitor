import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ContainerService } from './container.service';
import { ServiceActionDto } from './dto/service-action.dto';
import { CmTicketOnlyDto } from './dto/cm-ticket-only.dto';
import { Page } from '../auth/decorators/page.decorator';

@Page('containers')
@Controller('containers')
export class ContainerController {
  constructor(private containerService: ContainerService) {}

  @Get(':targetId')
  list(@CurrentUser() user: any, @Param('targetId') targetId: string) {
    return this.containerService.listStatus(user.sub, Number(targetId));
  }

  @Get(':targetId/:service/logs')
  getLogs(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Param('service') service: string,
    @Query('tail') tail?: string,
  ) {
    return this.containerService.getLogs(
      user.sub,
      Number(targetId),
      service,
      tail ? Number(tail) : 200,
    );
  }

  @Post(':targetId/up')
  up(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Body() dto: ServiceActionDto,
  ) {
    return this.containerService.up(user.sub, Number(targetId), dto.service, dto.cmTicket);
  }

  @Post(':targetId/down')
  down(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Body() dto: ServiceActionDto,
  ) {
    return this.containerService.down(user.sub, Number(targetId), dto.service, dto.cmTicket);
  }

  @Post(':targetId/up-all')
  upAll(@CurrentUser() user: any, @Param('targetId') targetId: string, @Body() dto: CmTicketOnlyDto) {
    return this.containerService.upAll(user.sub, Number(targetId), dto.cmTicket.trim());
  }

  @Post(':targetId/down-all')
  downAll(@CurrentUser() user: any, @Param('targetId') targetId: string, @Body() dto: CmTicketOnlyDto) {
    return this.containerService.downAll(user.sub, Number(targetId), dto.cmTicket.trim(), dto.confirmName);
  }
}
