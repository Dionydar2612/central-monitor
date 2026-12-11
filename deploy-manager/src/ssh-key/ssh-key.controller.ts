import { Body, Controller, Delete, Get, Param, Post, Put } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CreateSshKeyDto, KeyChoiceDto } from './dto/create-ssh-key.dto';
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

  @Delete('me/:targetId')
  deleteOwnKey(@CurrentUser() user: any, @Param('targetId') targetId: string) {
    return this.sshKeyService.deleteOwnKeyForTarget(user.sub, Number(targetId));
  }

  // ใช้ key ของใครกับเครื่องนี้ (ของตัวเอง / ผู้ใช้อื่น / Central)
  @Get('choices')
  listChoices(@CurrentUser() user: any) {
    return this.sshKeyService.listChoices(user.sub);
  }

  @Get('sources/:targetId')
  sources(@CurrentUser() user: any, @Param('targetId') targetId: string) {
    return this.sshKeyService.sourcesForTarget(user.sub, Number(targetId));
  }

  @Put('choice/:targetId')
  setChoice(@CurrentUser() user: any, @Param('targetId') targetId: string, @Body() dto: KeyChoiceDto) {
    return this.sshKeyService.setChoice(user, Number(targetId), dto.source, dto.userId ?? null, dto.remoteUser ?? null);
  }

  // user บนเครื่องปลายทาง (ให้เลือก) · ต่อไม่ได้ -> พิมพ์เอง
  @Get('remote-users/:targetId')
  remoteUsers(@CurrentUser() user: any, @Param('targetId') targetId: string) {
    return this.sshKeyService.remoteUsers(user.sub, Number(targetId));
  }

  @Roles('ADMIN')
  @Get()
  listAll() {
    return this.sshKeyService.listAllPublicKeys();
  }
}
