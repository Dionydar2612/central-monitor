import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { FileChangeError, writeWithBackup } from '../common/file-change';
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
      throw new BadRequestException('เครื่องนี้ไม่ได้ตั้งค่า docker compose (เลือก compose ที่หน้า Hosts)');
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
        detail: `file: ${conn.filePath}`,
        cmTicket,
      },
      (ctx) => this.writeContentRaw(userId, targetId, content, ctx),
    );
  }

  // Unaudited by itself — shared by writeContent (wrapped above) and
  // restoreBackup (wrapped under "compose.restore") to avoid double-logging.
  //   รายละเอียด audit: path · backup · ขนาด + sha256 ก่อน / หลัง (backup ไม่สำเร็จ = ไม่เขียนทับ)
  private async writeContentRaw(
    userId: number,
    targetId: number,
    content: string,
    ctx: { setDetail: (d: string) => void },
    restoredFrom?: string,
  ) {
    const conn = await this.connectionParams(userId, targetId);
    const run = (command: string) =>
      this.sshExecService.exec({
        host: conn.host,
        port: conn.port,
        username: conn.username,
        privateKey: conn.privateKey,
        command,
        sudoPassword: conn.sudoPassword,
      });
    try {
      const r = await writeWithBackup({ run, sudoPrefix: conn.sudoPrefix, path: conn.filePath, content, head: 'compose', restoredFrom });
      ctx.setDetail(r.lines.join('\n'));
      return { backupPath: r.backupPath, saved: true };
    } catch (e) {
      if (e instanceof FileChangeError) ctx.setDetail(e.auditLines.join('\n'));
      throw e;
    }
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
      async (ctx) => {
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
        return this.writeContentRaw(userId, targetId, readResult.stdout, ctx, backupPath);
      },
    );
  }

  async deleteBackup(userId: number, targetId: number, backupPath: string) {
    const conn = await this.connectionParams(userId, targetId);
    if (!backupPath.startsWith(`${conn.filePath}.bak.`) || /[\r\n]|\/\.\.\//.test(backupPath)) {
      throw new BadRequestException('Invalid backup path for this file');
    }
    return this.auditService.wrap(
      {
        userId,
        operationType: 'compose.backup.delete',
        targetId,
        targetName: conn.targetName,
        detail: `compose\nfile: ${conn.filePath}\nbackup deleted: ${backupPath}`,
      },
      async () => {
        const result = await this.sshExecService.exec({
          host: conn.host,
          port: conn.port,
          username: conn.username,
          privateKey: conn.privateKey,
          command: `${conn.sudoPrefix}rm -f ${shQuote(backupPath)}`,
          sudoPassword: conn.sudoPassword,
        });
        if (result.code !== 0) {
          throw new BadRequestException(`Failed to delete backup: ${result.stderr.trim() || 'unknown error'}`);
        }
        return { deleted: true };
      },
    );
  }
}
