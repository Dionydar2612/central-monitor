import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CreateSshKeyDto } from './dto/create-ssh-key.dto';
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

  @Roles('ADMIN')
  @Get()
  listAll() {
    return this.sshKeyService.listAllPublicKeys();
  }
}
