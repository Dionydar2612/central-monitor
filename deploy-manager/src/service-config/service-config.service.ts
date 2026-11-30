import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { SshKeyService } from '../ssh-key/ssh-key.service';
import { SshExecService } from '../terminal/ssh-exec.service';

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

@Injectable()
export class ServiceConfigService {
  constructor(
    private prisma: PrismaService,
    private sshKeyService: SshKeyService,
    private sshExecService: SshExecService,
    private auditService: AuditService,
  ) {}

  listForTarget(targetId: number) {
    return this.prisma.serviceConfig.findMany({
      where: { targetId },
      include: { files: true },
      orderBy: { serviceName: 'asc' },
    });
  }

  get(targetId: number, serviceName: string) {
    return this.prisma.serviceConfig.findUnique({
      where: { targetId_serviceName: { targetId, serviceName } },
      include: { files: true },
    });
  }

  async addFile(targetId: number, serviceName: string, label: string, filePath: string) {
    const config = await this.prisma.serviceConfig.upsert({
      where: { targetId_serviceName: { targetId, serviceName } },
      update: {},
      create: { targetId, serviceName },
    });

    return this.prisma.serviceConfigFile.upsert({
      where: { serviceConfigId_label: { serviceConfigId: config.id, label } },
      update: { filePath },
      create: { serviceConfigId: config.id, label, filePath },
    });
  }

  async removeFile(targetId: number, serviceName: string, label: string) {
    const config = await this.getConfigOrThrow(targetId, serviceName);
    await this.prisma.serviceConfigFile
      .delete({ where: { serviceConfigId_label: { serviceConfigId: config.id, label } } })
      .catch(() => undefined);
    return { deleted: true };
  }

  async readFileContent(userId: number, targetId: number, serviceName: string, label: string) {
    const config = await this.getConfigWithFiles(targetId, serviceName);
    const file = this.findFileOrThrow(config, label);
    const conn = await this.connectionParams(userId, targetId);
    const result = await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command: `${conn.sudoPrefix}cat ${shQuote(file.filePath)}`,
      sudoPassword: conn.sudoPassword,
    });
    if (result.code !== 0) {
      throw new BadRequestException(
        `Failed to read "${label}": ${result.stderr.trim() || 'unknown error'}`,
      );
    }
    return { label, filePath: file.filePath, content: result.stdout };
  }

  // Public, audited entry point for staff-initiated saves.
  async writeFileContent(
    userId: number,
    targetId: number,
    serviceName: string,
    label: string,
    content: string,
    cmTicket: string,
  ) {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    return this.auditService.wrap(
      {
        userId,
        operationType: 'config.write',
        targetId,
        targetName: target?.name,
        detail: `${serviceName}/${label}`,
        cmTicket,
      },
      () => this.writeFileContentRaw(userId, targetId, serviceName, label, content),
    );
  }

  // Unaudited by itself — used both by writeFileContent (wrapped above) and
  // by restoreBackup (wrapped under its own "config.restore" audit entry) so
  // a rollback doesn't also create a confusing extra "config.write" row.
  private async writeFileContentRaw(
    userId: number,
    targetId: number,
    serviceName: string,
    label: string,
    content: string,
  ) {
    const config = await this.getConfigWithFiles(targetId, serviceName);
    const file = this.findFileOrThrow(config, label);
    const conn = await this.connectionParams(userId, targetId);

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = `${file.filePath}.bak.${timestamp}`;

    await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command: `${conn.sudoPrefix}sh -c "cp -p ${shQuote(file.filePath)} ${shQuote(backupPath)} 2>/dev/null || true"`,
      sudoPassword: conn.sudoPassword,
    });

    const base64Content = Buffer.from(content, 'utf-8').toString('base64');
    const result = await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command: `${conn.sudoPrefix}sh -c "echo ${shQuote(base64Content)} | base64 -d | tee ${shQuote(
        file.filePath,
      )} > /dev/null"`,
      sudoPassword: conn.sudoPassword,
    });

    if (result.code !== 0) {
      throw new BadRequestException(
        `Failed to save "${label}": ${result.stderr.trim() || 'unknown error'}`,
      );
    }

    return { label, backupPath, saved: true };
  }

  async listBackups(userId: number, targetId: number, serviceName: string, label: string) {
    const config = await this.getConfigWithFiles(targetId, serviceName);
    const file = this.findFileOrThrow(config, label);
    const conn = await this.connectionParams(userId, targetId);

    const result = await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command: `${conn.sudoPrefix}sh -c "ls -1t ${shQuote(file.filePath)}.bak.* 2>/dev/null || true"`,
      sudoPassword: conn.sudoPassword,
    });

    const prefix = `${file.filePath}.bak.`;
    return result.stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && line.startsWith(prefix))
      .map((backupPath) => ({
        backupPath,
        timestamp: backupPath.slice(prefix.length),
      }));
  }

  async restoreBackup(
    userId: number,
    targetId: number,
    serviceName: string,
    label: string,
    backupPath: string,
    cmTicket: string,
  ) {
    const config = await this.getConfigWithFiles(targetId, serviceName);
    const file = this.findFileOrThrow(config, label);

    if (!backupPath.startsWith(`${file.filePath}.bak.`)) {
      throw new BadRequestException('Invalid backup path for this file');
    }

    const target = await this.prisma.target.findUnique({ where: { id: targetId } });

    return this.auditService.wrap(
      {
        userId,
        operationType: 'config.restore',
        targetId,
        targetName: target?.name,
        detail: `${serviceName}/${label} <- ${backupPath}`,
        cmTicket,
      },
      async () => {
        const conn = await this.connectionParams(userId, targetId);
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

        // this also creates a fresh backup of the current (pre-rollback)
        // content first — deliberately calling the *raw* write, not the
        // audited public one, so this shows as a single "config.restore" entry.
        return this.writeFileContentRaw(userId, targetId, serviceName, label, readResult.stdout);
      },
    );
  }

  async previewBackup(
    userId: number,
    targetId: number,
    serviceName: string,
    label: string,
    backupPath: string,
  ) {
    const config = await this.getConfigWithFiles(targetId, serviceName);
    const file = this.findFileOrThrow(config, label);

    if (!backupPath.startsWith(`${file.filePath}.bak.`)) {
      throw new BadRequestException('Invalid backup path for this file');
    }

    const conn = await this.connectionParams(userId, targetId);
    const result = await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command: `${conn.sudoPrefix}cat ${shQuote(backupPath)}`,
      sudoPassword: conn.sudoPassword,
    });

    if (result.code !== 0) {
      throw new BadRequestException(
        `Failed to read backup: ${result.stderr.trim() || 'unknown error'}`,
      );
    }

    return { backupPath, content: result.stdout };
  }

  async deleteBackup(
    userId: number,
    targetId: number,
    serviceName: string,
    label: string,
    backupPath: string,
  ) {
    const config = await this.getConfigWithFiles(targetId, serviceName);
    const file = this.findFileOrThrow(config, label);

    if (!backupPath.startsWith(`${file.filePath}.bak.`)) {
      throw new BadRequestException('Invalid backup path for this file');
    }

    const conn = await this.connectionParams(userId, targetId);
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

  private async getConfigOrThrow(targetId: number, serviceName: string) {
    const config = await this.prisma.serviceConfig.findUnique({
      where: { targetId_serviceName: { targetId, serviceName } },
    });
    if (!config) {
      throw new NotFoundException('Service config not found — add a file first');
    }
    return config;
  }

  private async getConfigWithFiles(targetId: number, serviceName: string) {
    const config = await this.prisma.serviceConfig.findUnique({
      where: { targetId_serviceName: { targetId, serviceName } },
      include: { files: true },
    });
    if (!config) {
      throw new NotFoundException('Service config not found — add a file first');
    }
    return config;
  }

  private findFileOrThrow(config: { files: { label: string; filePath: string }[] }, label: string) {
    const file = config.files.find((f) => f.label === label);
    if (!file) {
      throw new BadRequestException(`"${label}" is not in the editable file list for this service`);
    }
    return file;
  }

  private async connectionParams(userId: number, targetId: number) {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    if (!target) throw new NotFoundException('Target machine not found');
    const privateKey = await this.sshKeyService.getDecryptedPrivateKeyForUserAndTarget(
      userId,
      targetId,
    );
    const sudoPrefix = await this.sshKeyService.getSudoPrefixForUserAndTarget(userId, targetId);
    const sudoPassword = await this.sshKeyService.getDecryptedSudoPasswordForUserAndTarget(
      userId,
      targetId,
    );
    return { host: target.host, port: target.port, username: target.sshUsername, privateKey, sudoPrefix, sudoPassword: sudoPassword ?? undefined };
  }
}
