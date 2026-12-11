import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { SshKeyService } from '../ssh-key/ssh-key.service';
import { SshExecService } from '../terminal/ssh-exec.service';

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

@Injectable()
export class ComposeEditorService {
  constructor(
    private prisma: PrismaService,
    private sshKeyService: SshKeyService,
    private sshExecService: SshExecService,
    private auditService: AuditService,
  ) {}

  private async connectionParams(userId: number, targetId: number) {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    if (!target) throw new NotFoundException('Target machine not found');
    if (!target.composeFilePath) {
      throw new NotFoundException('This target has no composeFilePath configured');
    }
    const privateKey = await this.sshKeyService.getDecryptedPrivateKeyForUserAndTarget(
      userId,
      targetId,
    );
    const sudoPrefix = await this.sshKeyService.getSudoPrefixForUserAndTarget(userId, targetId);
    const sudoPassword = await this.sshKeyService.getDecryptedSudoPasswordForUserAndTarget(
      userId,
      targetId,
    );
    return {
      host: target.host,
      port: target.port,
      username: await this.sshKeyService.getRemoteUserForUserAndTarget(userId, targetId, target.sshUsername),
      privateKey,
      sudoPrefix,
      sudoPassword: sudoPassword ?? undefined,
      filePath: target.composeFilePath,
      targetName: target.name,
    };
  }

  async readContent(userId: number, targetId: number) {
    const conn = await this.connectionParams(userId, targetId);
    const result = await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command: `${conn.sudoPrefix}cat ${shQuote(conn.filePath)}`,
      sudoPassword: conn.sudoPassword,
    });
    if (result.code !== 0) {
      throw new BadRequestException(
        `Failed to read docker-compose.yml: ${result.stderr.trim() || 'unknown error'}`,
      );
    }
    return { filePath: conn.filePath, content: result.stdout };
  }

  // Public, audited entry point.
  async writeContent(userId: number, targetId: number, content: string, cmTicket: string) {
    const conn = await this.connectionParams(userId, targetId);
    return this.auditService.wrap(
      {
        userId,
        operationType: 'compose.write',
        targetId,
        targetName: conn.targetName,
        detail: conn.filePath,
        cmTicket,
      },
      () => this.writeContentRaw(userId, targetId, content),
    );
  }

  // Unaudited by itself — shared by writeContent (wrapped above) and
  // restoreBackup (wrapped under "compose.restore") to avoid double-logging.
  private async writeContentRaw(userId: number, targetId: number, content: string) {
    const conn = await this.connectionParams(userId, targetId);

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = `${conn.filePath}.bak.${timestamp}`;

    await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command: `${conn.sudoPrefix}sh -c "cp -p ${shQuote(conn.filePath)} ${shQuote(backupPath)} 2>/dev/null || true"`,
      sudoPassword: conn.sudoPassword,
    });

    const base64Content = Buffer.from(content, 'utf-8').toString('base64');
    const result = await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command: `${conn.sudoPrefix}sh -c "echo ${shQuote(base64Content)} | base64 -d | tee ${shQuote(
        conn.filePath,
      )} > /dev/null"`,
      sudoPassword: conn.sudoPassword,
    });

    if (result.code !== 0) {
      throw new BadRequestException(
        `Failed to save docker-compose.yml: ${result.stderr.trim() || 'unknown error'}`,
      );
    }

    return { backupPath, saved: true };
  }

  async listBackups(userId: number, targetId: number) {
    const conn = await this.connectionParams(userId, targetId);
    const result = await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command: `${conn.sudoPrefix}sh -c "ls -1t ${shQuote(conn.filePath)}.bak.* 2>/dev/null || true"`,
      sudoPassword: conn.sudoPassword,
    });

    const prefix = `${conn.filePath}.bak.`;
    return result.stdout
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && l.startsWith(prefix))
      .map((backupPath) => ({ backupPath, timestamp: backupPath.slice(prefix.length) }));
  }

  async previewBackup(userId: number, targetId: number, backupPath: string) {
    const conn = await this.connectionParams(userId, targetId);
    if (!backupPath.startsWith(`${conn.filePath}.bak.`)) {
      throw new BadRequestException('Invalid backup path for this file');
    }
    const result = await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command: `${conn.sudoPrefix}cat ${shQuote(backupPath)}`,
      sudoPassword: conn.sudoPassword,
    });
    if (result.code !== 0) {
      throw new BadRequestException(`Failed to read backup: ${result.stderr.trim() || 'unknown error'}`);
    }
    return { backupPath, content: result.stdout };
  }

  async restoreBackup(userId: number, targetId: number, backupPath: string, cmTicket: string) {
    const conn = await this.connectionParams(userId, targetId);
    if (!backupPath.startsWith(`${conn.filePath}.bak.`)) {
      throw new BadRequestException('Invalid backup path for this file');
    }

    return this.auditService.wrap(
      {
        userId,
        operationType: 'compose.restore',
        targetId,
        targetName: conn.targetName,
        detail: `${conn.filePath} <- ${backupPath}`,
        cmTicket,
      },
      async () => {
        const readResult = await this.sshExecService.exec({
          host: conn.host,
          port: conn.port,
          username: conn.username,
          privateKey: conn.privateKey,
          command: `${conn.sudoPrefix}cat ${shQuote(backupPath)}`,
          sudoPassword: conn.sudoPassword,
        });
        if (readResult.code !== 0) {
          throw new BadRequestException(
            `Failed to read backup: ${readResult.stderr.trim() || 'unknown error'}`,
          );
        }
        return this.writeContentRaw(userId, targetId, readResult.stdout);
      },
    );
  }

  async deleteBackup(userId: number, targetId: number, backupPath: string) {
    const conn = await this.connectionParams(userId, targetId);
    if (!backupPath.startsWith(`${conn.filePath}.bak.`)) {
      throw new BadRequestException('Invalid backup path for this file');
    }
    const result = await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command: `${conn.sudoPrefix}rm -f ${shQuote(backupPath)}`,
      sudoPassword: conn.sudoPassword,
    });
    if (result.code !== 0) {
      throw new BadRequestException(
        `Failed to delete backup: ${result.stderr.trim() || 'unknown error'}`,
      );
    }
    return { deleted: true };
  }
}
