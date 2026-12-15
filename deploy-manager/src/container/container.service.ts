import { BadRequestException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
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

const SERVICE_TIMEOUT_MS = 5 * 60_000;  // up / down ราย service (pull image ได้)
const STACK_TIMEOUT_MS = 10 * 60_000;   // Up / Down ทั้งหมด
export const NO_COMPOSE = 'เครื่องนี้ไม่ได้ตั้งค่า docker compose (เลือก compose ที่หน้า Hosts)';

function failMessage(r: { stdout: string; stderr: string; code: number | null }) {
  return (r.stderr.trim() || r.stdout.trim() || `exit code ${r.code}`).slice(-3000);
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
      throw new BadRequestException(NO_COMPOSE);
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

  private async execCompose(userId: number, targetId: number, args: string, timeoutMs?: number) {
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
      timeoutMs,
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
          const r = await this.execCompose(userId, targetId, `up -d --force-recreate ${shQuote(service)}`, SERVICE_TIMEOUT_MS);
          if (r.code !== 0) throw new BadRequestException(`docker compose up ${service} ล้มเหลว: ${failMessage(r)}`);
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
          const r = await this.execCompose(userId, targetId, `stop ${shQuote(service)}`, SERVICE_TIMEOUT_MS);
          if (r.code !== 0) throw new BadRequestException(`docker compose stop ${service} ล้มเหลว: ${failMessage(r)}`);
          const status = await this.listStatus(userId, targetId);
          const row = status.find((s) => s.service === service);
          return { service, row };
        },
      );
    } finally {
      this.lockService.release(targetId, service);
    }
  }

  // Up ทั้งหมด: docker compose up -d --force-recreate ทุก service แล้วรายงาน running x/y + ตัวที่ไม่ปกติ
  async upAll(userId: number, targetId: number, cmTicket: string) {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    if (!target) throw new NotFoundException('Target machine not found');
    if (!target.composeFilePath) throw new BadRequestException(NO_COMPOSE);
    this.lockService.acquireStack(targetId);
    try {
      return await this.auditService.wrap(
        { userId, operationType: 'compose.up.all', targetId, targetName: target.name, detail: target.composeFilePath, cmTicket },
        async (ctx) => {
          const r = await this.execCompose(userId, targetId, 'up -d --force-recreate', STACK_TIMEOUT_MS);
          if (r.code !== 0) throw new BadRequestException(`docker compose up ทั้งหมดล้มเหลว: ${failMessage(r)}`);
          await new Promise((resolve) => setTimeout(resolve, 3000));
          const rows = await this.listStatus(userId, targetId);
          const bad = rows.filter((x) => x.state !== 'running' || /restarting/i.test(x.status));
          const running = rows.length - bad.length;
          ctx.setDetail(
            `${target.composeFilePath}\nrunning ${running}/${rows.length}` +
              (bad.length ? `\nไม่ปกติ: ${bad.map((b) => `${b.service} (${b.state} ${b.status})`).join(', ')}` : ''),
          );
          return { running, total: rows.length, unhealthy: bad, rows, output: failMessage({ ...r, code: 0 }) };
        },
      );
    } finally {
      this.lockService.releaseStack(targetId);
    }
  }

  // Down ทั้งหมด: docker compose down (หยุด + ลบ container / network ของ stack · volume ยังอยู่)
  async downAll(userId: number, targetId: number, cmTicket: string, confirmName?: string) {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    if (!target) throw new NotFoundException('Target machine not found');
    if (!target.composeFilePath) throw new BadRequestException(NO_COMPOSE);
    if ((confirmName ?? '').trim() !== target.name) {
      throw new BadRequestException(`พิมพ์ชื่อเครื่อง "${target.name}" ให้ตรงเพื่อยืนยัน Down ทั้งหมด`);
    }
    this.lockService.acquireStack(targetId);
    try {
      return await this.auditService.wrap(
        { userId, operationType: 'compose.down.all', targetId, targetName: target.name, detail: target.composeFilePath, cmTicket },
        async (ctx) => {
          const before = await this.listStatus(userId, targetId).catch(() => []);
          const r = await this.execCompose(userId, targetId, 'down', STACK_TIMEOUT_MS);
          if (r.code !== 0) throw new BadRequestException(`docker compose down ล้มเหลว: ${failMessage(r)}`);
          const after = await this.listStatus(userId, targetId).catch(() => []);
          ctx.setDetail(
            `${target.composeFilePath}\nลบ service: ${before.map((b) => b.service).join(', ') || '(ไม่มี container)'}` +
              (after.length ? `\nยังเหลือ: ${after.map((a) => a.service).join(', ')}` : ''),
          );
          return { removed: before.map((b) => b.service), remaining: after, output: failMessage({ ...r, code: 0 }) };
        },
      );
    } finally {
      this.lockService.releaseStack(targetId);
    }
  }
}
