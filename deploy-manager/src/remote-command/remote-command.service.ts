import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SshKeyService } from '../ssh-key/ssh-key.service';
import { SshExecParams, SshExecService } from '../terminal/ssh-exec.service';
import { shQuote } from '../common/shell';

export interface RemoteConn {
  targetId: number;
  targetName: string;
  host: string;
  port: number;
  username: string;
  privateKey: string;
  sudoMode: string;
  sudoPrefix: string;
  sudoPassword?: string;
}

// จุดรวมการรันคำสั่งที่ admin ตั้งไว้ (Service Control / Script Runner) ด้วย key / user / sudo ของผู้สั่งงาน
@Injectable()
export class RemoteCommandService {
  constructor(
    private prisma: PrismaService,
    private sshKeys: SshKeyService,
    private sshExec: SshExecService,
  ) {}

  // ผู้ใช้ที่ถูกจำกัดเครื่อง (Central > User Management) เรียก /services/:id /scripts/:id ของเครื่องอื่นไม่ได้
  assertMachine(user: { role?: string; machines?: string[] | null } | undefined, targetName: string) {
    if (!user || user.role === 'ADMIN' || !Array.isArray(user.machines)) return;
    if (!user.machines.includes(targetName)) {
      throw new ForbiddenException('ไม่มีสิทธิ์เครื่องนี้ (ขอสิทธิ์จาก admin ที่ Central Monitor > User Management)');
    }
  }

  // ปุ่มสั่งงานใช้ได้ไหม (ไม่มี key ของเครื่องนั้น -> ปิดปุ่มพร้อมเหตุผล)
  async access(userId: number, targetId: number): Promise<{ ok: boolean; reason: string | null; sudoMode: string }> {
    const own = await this.prisma.sshKey.findUnique({ where: { userId_targetId: { userId, targetId } } });
    if (own) return { ok: true, reason: null, sudoMode: own.sudoMode };
    if (this.sshKeys.centralKeyInfo().enabled) return { ok: true, reason: null, sudoMode: 'none' };
    return { ok: false, reason: 'ยังไม่มี SSH key ของคุณสำหรับเครื่องนี้ (เพิ่มที่ My SSH Keys)', sudoMode: 'none' };
  }

  async connect(userId: number, targetId: number): Promise<RemoteConn> {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    if (!target) throw new NotFoundException('Target machine not found');
    const a = await this.access(userId, targetId);
    if (!a.ok) throw new BadRequestException(a.reason);
    const privateKey = await this.sshKeys.getDecryptedPrivateKeyForUserAndTarget(userId, targetId);
    const sudoPassword = await this.sshKeys.getDecryptedSudoPasswordForUserAndTarget(userId, targetId);
    return {
      targetId,
      targetName: target.name,
      host: target.host,
      port: target.port,
      username: await this.sshKeys.getRemoteUserForUserAndTarget(userId, targetId, target.sshUsername),
      privateKey,
      sudoMode: a.sudoMode,
      sudoPrefix: await this.sshKeys.getSudoPrefixForUserAndTarget(userId, targetId),
      sudoPassword: sudoPassword ?? undefined,
    };
  }

  // คำสั่งจากฐานข้อมูล -> sh -c '<คำสั่ง>' (sudo ตาม mode ที่ผู้สั่งตั้งไว้กับ key ของเครื่องนั้น)
  //   useSudo แต่ mode = none -> ปฏิเสธทันที
  wrap(conn: RemoteConn, command: string, useSudo: boolean, workingDir?: string | null): string {
    if (useSudo && conn.sudoMode === 'none') {
      throw new BadRequestException(
        `คำสั่งนี้ต้องใช้ sudo แต่ sudo mode ของคุณบนเครื่อง ${conn.targetName} เป็น none - ตั้งที่ My SSH Keys ก่อน`,
      );
    }
    const body = workingDir ? `cd ${shQuote(workingDir)} && ${command}` : command;
    return `${useSudo ? conn.sudoPrefix : ''}sh -c ${shQuote(body)}`;
  }

  run(conn: RemoteConn, command: string, opts: Partial<Pick<SshExecParams, 'timeoutMs' | 'onData' | 'stdin'>> & { useSudo?: boolean } = {}) {
    return this.sshExec.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command,
      sudoPassword: opts.useSudo === false ? undefined : conn.sudoPassword,
      timeoutMs: opts.timeoutMs,
      onData: opts.onData,
      stdin: opts.stdin,
    });
  }
}
