import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { BuildProfileService } from './build-profile.service';
import { UpsertBuildProfileDto } from './dto/upsert-build-profile.dto';
import { Page } from '../auth/decorators/page.decorator';

@Page('build')
@Controller('build-profiles')
export class BuildProfileController {
  constructor(private buildProfileService: BuildProfileService) {}

  @Get(':targetId')
  listForTarget(@Param('targetId') targetId: string) {
    return this.buildProfileService.listForTarget(Number(targetId));
  }

  @Roles('ADMIN')
  @Post(':targetId')
  upsert(@CurrentUser() user: any, @Param('targetId') targetId: string, @Body() dto: UpsertBuildProfileDto) {
    return this.buildProfileService.upsert(user.sub, Number(targetId), dto);
  }

  @Roles('ADMIN')
  @Delete(':targetId/:label')
  remove(@CurrentUser() user: any, @Param('targetId') targetId: string, @Param('label') label: string) {
    return this.buildProfileService.remove(user.sub, Number(targetId), label);
  }
}
