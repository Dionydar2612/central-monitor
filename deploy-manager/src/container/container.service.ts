import { Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import * as path from 'path';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { SshKeyService } from '../ssh-key/ssh-key.service';
import { SshExecService } from '../terminal/ssh-exec.service';
import { ContainerLockService } from './container-lock.service';

interface ContainerRow {
  Service: string;
  State: string;
  Status: string;
  Image: string;
  Publishers?: { PublishedPort?: number; TargetPort?: number }[];
}

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

@Injectable()
export class ContainerService {
  constructor(
    private prisma: PrismaService,
    private sshKeyService: SshKeyService,
    private sshExecService: SshExecService,
    private lockService: ContainerLockService,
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
      composeDir: path.dirname(target.composeFilePath),
      composeFile: path.basename(target.composeFilePath),
      targetName: target.name,
    };
  }

  private async execCompose(userId: number, targetId: number, args: string) {
    const conn = await this.connectionParams(userId, targetId);
    const command = `${conn.sudoPrefix}sh -c "cd ${shQuote(conn.composeDir)} && docker compose -f ${shQuote(
      conn.composeFile,
    )} ${args}"`;
    return this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command,
      sudoPassword: conn.sudoPassword,
    });
  }

  async listStatus(userId: number, targetId: number) {
    const result = await this.execCompose(userId, targetId, 'ps -a --format json');

    if (result.code !== 0) {
      const message = result.stderr.trim() || result.stdout.trim() || `exit code ${result.code}`;
      throw new InternalServerErrorException(`Failed to list containers: ${message.slice(0, 2000)}`);
    }

    const rows: ContainerRow[] = result.stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line));

    return rows.map((row) => ({
      service: row.Service,
      state: row.State,
      status: row.Status,
      image: row.Image,
      ports: (row.Publishers ?? [])
        .filter((p) => p.PublishedPort)
        .map((p) => `${p.PublishedPort}->${p.TargetPort}`)
        .join(', '),
    }));
  }

  async getLogs(userId: number, targetId: number, service: string, tailLines: number) {
    const result = await this.execCompose(
      userId,
      targetId,
      `logs --no-color -t --tail=${tailLines} ${shQuote(service)}`,
    );
    if (result.code !== 0) {
      const message = result.stderr.trim() || result.stdout.trim() || `exit code ${result.code}`;
      throw new InternalServerErrorException(`Failed to get logs: ${message.slice(0, 4000)}`);
    }
    return { service, logs: result.stdout };
  }

  async up(userId: number, targetId: number, service: string, cmTicket: string) {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    this.lockService.acquire(targetId, service);
    try {
      return await this.auditService.wrap(
        {
          userId,
          operationType: 'compose.up',
          targetId,
          targetName: target?.name,
          detail: service,
          cmTicket,
        },
        async () => {
          await this.execCompose(userId, targetId, `up -d --force-recreate ${shQuote(service)}`);
          await new Promise((resolve) => setTimeout(resolve, 3000));
          const status = await this.listStatus(userId, targetId);
          const row = status.find((s) => s.service === service);
          const healthy = !!row && row.state === 'running' && !/restarting/i.test(row.status);
          return { service, healthy, row };
        },
      );
    } finally {
      this.lockService.release(targetId, service);
    }
  }

  async down(userId: number, targetId: number, service: string, cmTicket: string) {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    this.lockService.acquire(targetId, service);
    try {
      return await this.auditService.wrap(
        {
          userId,
          operationType: 'compose.down',
          targetId,
          targetName: target?.name,
          detail: service,
          cmTicket,
        },
        async () => {
          await this.execCompose(userId, targetId, `stop ${shQuote(service)}`);
          const status = await this.listStatus(userId, targetId);
          const row = status.find((s) => s.service === service);
          return { service, row };
        },
      );
    } finally {
      this.lockService.release(targetId, service);
    }
  }
}
