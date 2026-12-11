import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { SshKeyService } from '../ssh-key/ssh-key.service';
import { SshExecService } from './ssh-exec.service';

const ALLOWED_TABS: Record<string, string> = {
  htop: 'top -bn1',
  iotop: 'iotop -bn1 -o 2>&1 || echo "iotop not available"',
  ps: 'ps -ef',
  df: 'df -h',
  free: 'free -h',
};
import { Page } from '../auth/decorators/page.decorator';

@Page('terminal')
@Controller('terminal')
export class TerminalController {
  constructor(
    private prisma: PrismaService,
    private sshKeyService: SshKeyService,
    private sshExecService: SshExecService,
  ) {}

  @Get('tabs')
  listTabs() {
    return Object.keys(ALLOWED_TABS);
  }

  @Get(':targetId/:tab')
  async view(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Param('tab') tab: string,
  ) {
    const baseCommand = ALLOWED_TABS[tab];
    if (!baseCommand) {
      throw new BadRequestException(`Unknown tab "${tab}"`);
    }

    const target = await this.prisma.target.findUnique({
      where: { id: Number(targetId) },
    });
    if (!target) {
      throw new NotFoundException('Target machine not found');
    }

    const privateKey = await this.sshKeyService.getDecryptedPrivateKeyForUserAndTarget(
      user.sub,
      target.id,
    );

    const sudoPrefix = await this.sshKeyService.getSudoPrefixForUserAndTarget(user.sub, target.id);
    const sudoPassword = await this.sshKeyService.getDecryptedSudoPasswordForUserAndTarget(
      user.sub,
      target.id,
    );

    const result = await this.sshExecService.exec({
      host: target.host,
      port: target.port,
      username: await this.sshKeyService.getRemoteUserForUserAndTarget(user.sub, target.id, target.sshUsername),
      privateKey,
      command: `${sudoPrefix}${baseCommand}`,
      sudoPassword: sudoPassword ?? undefined,
    });

    return {
      tab,
      target: target.name,
      generatedAt: new Date().toISOString(),
      output: result.stdout || result.stderr,
      exitCode: result.code,
    };
  }
}
