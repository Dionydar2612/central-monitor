import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Client } from 'ssh2';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { SshKeyService } from '../ssh-key/ssh-key.service';
import { SshExecService } from '../terminal/ssh-exec.service';
import { BuildLockService } from './build-lock.service';

const BUILD_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

interface Conn {
  host: string;
  port: number;
  username: string;
  privateKey: string;
  sudoPrefix: string;
  sudoPassword?: string;
}

@Injectable()
export class BuildService implements OnModuleInit {
  // backend เริ่มใหม่ระหว่าง build / import -> job ค้าง running เปลี่ยนเป็น failed
  async onModuleInit() {
    const r = await this.prisma.buildJob.updateMany({
      where: { status: 'running' },
      data: { status: 'failed', finishedAt: new Date(), log: '(backend เริ่มทำงานใหม่ระหว่างที่งานนี้รันอยู่ - ไม่ทราบผล)' },
    });
    if (r.count) new Logger('Build').warn(`${r.count} build/import job(s) ค้าง running -> failed`);
  }

  constructor(
    private prisma: PrismaService,
    private sshKeyService: SshKeyService,
    private sshExecService: SshExecService,
    private lockService: BuildLockService,
    private auditService: AuditService,
  ) {}

  private async connectionParams(userId: number, targetId: number): Promise<Conn> {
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
    return {
      host: target.host,
      port: target.port,
      username: await this.sshKeyService.getRemoteUserForUserAndTarget(userId, targetId, target.sshUsername),
      privateKey,
      sudoPrefix,
      sudoPassword: sudoPassword ?? undefined,
    };
  }

  private uploadFile(conn: Conn, remotePath: string, buffer: Buffer): Promise<void> {
    return new Promise((resolve, reject) => {
      const client = new Client();
      const finish = (err?: Error) => {
        client.end();
        if (err) reject(err);
        else resolve();
      };
      client
        .on('ready', () => {
          client.sftp((err, sftp) => {
            if (err) return finish(err);
            const stream = sftp.createWriteStream(remotePath);
            stream.on('close', () => finish());
            stream.on('error', (e: Error) => finish(e));
            stream.end(buffer);
          });
        })
        .on('error', (err) => finish(err))
        .connect({
          host: conn.host,
          port: conn.port,
          username: conn.username,
          privateKey: conn.privateKey,
        });
    });
  }

  async startBuild(
    userId: number,
    targetId: number,
    buildProfileId: number,
    tag: string,
    file: { originalname: string; buffer: Buffer },
    cmTicket: string,
  ) {
    if (!tag || !tag.trim()) {
      throw new BadRequestException('tag is required');
    }
    if (!file) {
      throw new BadRequestException('source file is required');
    }
    if (!buildProfileId) {
      throw new BadRequestException('buildProfileId is required');
    }
    if (!cmTicket || !cmTicket.trim()) {
      throw new BadRequestException('cmTicket is required');
    }

    this.lockService.acquire(targetId);

    let conn: Conn;
    let job: { id: number };
    let auditEntry: { id: number };
    try {
      const target = await this.prisma.target.findUnique({ where: { id: targetId } });
      if (!target) throw new NotFoundException('Target machine not found');

      const profile = await this.prisma.buildProfile.findUnique({ where: { id: buildProfileId } });
      if (!profile || profile.targetId !== targetId) {
        throw new NotFoundException('Build profile not found for this target');
      }
      if (profile.kind === 'import') {
        throw new BadRequestException(`profile "${profile.label}" เป็นประเภท Import image - ใช้ปุ่มเริ่ม Import แทน`);
      }

      conn = await this.connectionParams(userId, targetId);

      job = await this.prisma.buildJob.create({
        data: {
          targetId,
          buildProfileId,
          userId,
          tag: tag.trim(),
          sourceName: file.originalname,
          status: 'running',
        },
      });

      auditEntry = await this.auditService.start({
        userId,
        operationType: 'build.start',
        targetId,
        targetName: target.name,
        detail: `${profile.label} tag=${tag.trim()} source=${file.originalname}`,
        cmTicket,
      });

      const remotePath = `/tmp/build-uploads/job-${job.id}-${sanitizeFilename(file.originalname)}`;

      await this.sshExecService.exec({
        host: conn.host,
        port: conn.port,
        username: conn.username,
        privateKey: conn.privateKey,
        command: 'mkdir -p /tmp/build-uploads',
      });

      await this.uploadFile(conn, remotePath, file.buffer);

      // Fire-and-forget: the actual docker build runs in the background and
      // can take several minutes, well beyond a normal HTTP request. The
      // audit entry created above is finished when this background job
      // completes, not when this HTTP request returns.
      this.runBuildAsync(
        job.id,
        targetId,
        conn,
        profile.scriptPath,
        tag.trim(),
        remotePath,
        auditEntry.id,
      ).catch(() => undefined);

      return job;
    } catch (e) {
      this.lockService.release(targetId);
      throw e;
    }
  }

  private async runBuildAsync(
    jobId: number,
    targetId: number,
    conn: Conn,
    scriptPath: string,
    tag: string,
    remoteSourcePath: string,
    auditLogId: number,
  ) {
    try {
      const command = `${conn.sudoPrefix}${scriptPath} -t ${shQuote(tag)} -s ${shQuote(remoteSourcePath)}`;

      const result = await this.sshExecService.exec({
        host: conn.host,
        port: conn.port,
        username: conn.username,
        privateKey: conn.privateKey,
        command,
        sudoPassword: conn.sudoPassword,
        timeoutMs: BUILD_TIMEOUT_MS,
      });

      const log = `--- STDOUT ---\n${result.stdout}\n--- STDERR ---\n${result.stderr}`;
      const success = result.code === 0;

      await this.prisma.buildJob.update({
        where: { id: jobId },
        data: {
          status: success ? 'success' : 'failed',
          exitCode: result.code,
          log,
          finishedAt: new Date(),
        },
      });

      await this.auditService.finish(
        auditLogId,
        success ? 'success' : 'failed',
        success ? undefined : (result.stderr.trim() || result.stdout.trim() || `exit code ${result.code}`),
      );

      await this.sshExecService
        .exec({
          host: conn.host,
          port: conn.port,
          username: conn.username,
          privateKey: conn.privateKey,
          command: `rm -f ${shQuote(remoteSourcePath)}`,
        })
        .catch(() => undefined);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await this.prisma.buildJob.update({
        where: { id: jobId },
        data: {
          status: 'failed',
          log: message,
          finishedAt: new Date(),
        },
      });
      await this.auditService.finish(auditLogId, 'failed', message);
    } finally {
      this.lockService.release(targetId);
    }
  }

  getJob(jobId: number) {
    return this.prisma.buildJob.findUnique({ where: { id: jobId } });
  }

  listJobsForTarget(targetId: number) {
    return this.prisma.buildJob.findMany({
      where: { targetId },
      include: { buildProfile: true },
      orderBy: { startedAt: 'desc' },
      take: 50,
    });
  }
}
