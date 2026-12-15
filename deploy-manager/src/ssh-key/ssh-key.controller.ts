import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CreateSshKeyDto } from './dto/create-ssh-key.dto';
import { UpdateSshSettingsDto } from './dto/update-settings.dto';
import { SshKeyService } from './ssh-key.service';
import { Page } from '../auth/decorators/page.decorator';

@Page('ssh-key', 'hosts')
@Controller('ssh-keys')
export class SshKeyController {
  constructor(private sshKeyService: SshKeyService) {}

  @Get('central')
  centralKey() {
    return this.sshKeyService.centralKeyInfo();
  }

  @Get('me')
  listOwnKeys(@CurrentUser() user: any) {
    return this.sshKeyService.listOwnKeys(user.sub);
  }

  @Get('me/:targetId')
  getOwnKey(@CurrentUser() user: any, @Param('targetId') targetId: string) {
    return this.sshKeyService.getOwnKeyForTarget(user.sub, Number(targetId));
  }

  @Post('me/:targetId')
  submitOwnKey(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Body() dto: CreateSshKeyDto,
  ) {
    return this.sshKeyService.upsertKeyForTarget(
      user.sub,
      Number(targetId),
      dto.privateKey,
      dto.passphrase,
      dto.sudoMode,
      dto.sudoPassword,
      dto.remoteUser,
    );
  }

  // SSH user + sudo ของเครื่องนี้ (ไม่ต้องวาง key ใหม่)
  @Patch('me/:targetId/settings')
  updateSettings(@CurrentUser() user: any, @Param('targetId') targetId: string, @Body() dto: UpdateSshSettingsDto) {
    return this.sshKeyService.updateSettings(user.sub, Number(targetId), dto);
  }

  // ทดสอบการเชื่อมต่อ (SSH + sudo) ด้วย key / user / sudo ที่ใช้จริงกับเครื่องนี้
  @Post('me/:targetId/test')
  test(@CurrentUser() user: any, @Param('targetId') targetId: string) {
    return this.sshKeyService.testConnection(user.sub, Number(targetId));
  }

  @Delete('me/:targetId')
  deleteOwnKey(@CurrentUser() user: any, @Param('targetId') targetId: string) {
    return this.sshKeyService.deleteOwnKeyForTarget(user.sub, Number(targetId));
  }

  @Roles('ADMIN')
  @Get()
  listAll() {
    return this.sshKeyService.listAllPublicKeys();
  }
}
