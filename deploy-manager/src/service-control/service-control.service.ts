import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { managedKey } from '../common/config-owner';
import { keepTail } from '../common/shell';
import { PrismaService } from '../prisma/prisma.service';
import { ActionLockService } from '../remote-command/action-lock.service';
import { RemoteCommandService } from '../remote-command/remote-command.service';
import { UpsertManagedServiceDto } from './dto/service.dto';

type Action = 'start' | 'stop' | 'restart';
const ACTION_FIELD: Record<Action, 'startCommand' | 'stopCommand' | 'restartCommand'> = {
  start: 'startCommand',
  stop: 'stopCommand',
  restart: 'restartCommand',
};
const MAX_OUTPUT = 20_000;            // ผลของ action ที่แสดง (ตัวอักษร)
const STATUS_TIMEOUT_MS = 20_000;     // status command ต่อ service

type Jwt = { sub: number; role?: string; machines?: string[] | null };

function clean(v?: string | null): string | null {
  const t = (v ?? '').trim();
  return t ? t : null;
}

@Injectable()
export class ServiceControlService {
  constructor(
    private prisma: PrismaService,
    private remote: RemoteCommandService,
    private locks: ActionLockService,
    private audit: AuditService,
  ) {}

  private async target(user: Jwt, targetId: number) {
    const t = await this.prisma.target.findUnique({ where: { id: targetId } });
    if (!t) throw new NotFoundException('Target machine not found');
    this.remote.assertMachine(user, t.name);
    return t;
  }

  private async service(user: Jwt, id: number) {
    const s = await this.prisma.managedService.findUnique({ where: { id }, include: { target: true } });
    if (!s) throw new NotFoundException('ไม่พบ service นี้');
    this.remote.assertMachine(user, s.target.name);
    return s;
  }

  async list(user: Jwt, targetId: number) {
    await this.target(user, targetId);
    const rows = await this.prisma.managedService.findMany({ where: { targetId }, orderBy: { name: 'asc' } });
    const configs = await this.prisma.serviceConfig.findMany({
      where: { targetId, serviceName: { in: rows.map((r) => managedKey(r.id)) } },
      include: { _count: { select: { files: true } } },
    });
    const files = new Map(configs.map((c) => [c.serviceName, c._count.files]));
    const access = await this.remote.access(user.sub, targetId);
    return {
      access,
      items: rows.map((r) => ({
        ...r,
        configKey: managedKey(r.id),
        configFiles: files.get(managedKey(r.id)) ?? 0,
        busy: this.locks.isLocked(`svc:${r.id}`),
      })),
    };
  }

  // สถานะทุก service ของเครื่อง: รัน status command (exit 0 = running) · ไม่ตั้ง / ล้ม = unknown
  async status(user: Jwt, targetId: number) {
    await this.target(user, targetId);
    const rows = await this.prisma.managedService.findMany({ where: { targetId }, orderBy: { name: 'asc' } });
    const access = await this.remote.access(user.sub, targetId);
    if (!access.ok) {
      return rows.map((r) => ({ id: r.id, status: 'unknown', exitCode: null, checkedAt: new Date().toISOString(), message: access.reason }));
    }
    const conn = await this.remote.connect(user.sub, targetId);
    return Promise.all(rows.map((r) => this.checkOne(conn, r)));
  }

  private async checkOne(
    conn: Awaited<ReturnType<RemoteCommandService['connect']>>,
    r: { id: number; statusCommand: string | null; useSudo: boolean; timeoutSec: number },
  ) {
    const checkedAt = new Date().toISOString();
    if (!r.statusCommand) return { id: r.id, status: 'unknown', exitCode: null, checkedAt, message: 'ไม่ได้ตั้งคำสั่ง status' };
    try {
      const cmd = this.remote.wrap(conn, r.statusCommand, r.useSudo);
      const res = await this.remote.run(conn, cmd, { useSudo: r.useSudo, timeoutMs: Math.min(STATUS_TIMEOUT_MS, r.timeoutSec * 1000) });
      return {
        id: r.id,
        status: res.code === 0 ? 'running' : 'stopped',
        exitCode: res.code,
        checkedAt,
        message: res.code === 0 ? null : (res.stderr.trim() || res.stdout.trim()).slice(0, 300) || null,
      };
    } catch (e) {
      // sudo / SSH ใช้ไม่ได้ = ไม่รู้สถานะ (ไม่ใช่ stopped)
      return { id: r.id, status: 'unknown', exitCode: null, checkedAt, message: e instanceof Error ? e.message : String(e) };
    }
  }

  async action(user: Jwt, id: number, action: Action, cmTicket: string) {
    const svc = await this.service(user, id);
    const command = svc[ACTION_FIELD[action]];
    if (!command) throw new BadRequestException(`service "${svc.name}" ไม่ได้ตั้งคำสั่ง ${action}`);
    const lockKey = `svc:${svc.id}`;
    this.locks.acquire(lockKey, `service "${svc.name}" กำลังทำงานอื่นอยู่ (รอให้เสร็จก่อน)`);
    try {
      const conn = await this.remote.connect(user.sub, svc.targetId);
      const wrapped = this.remote.wrap(conn, command, svc.useSudo);
      const entry = await this.audit.start({
        userId: user.sub,
        operationType: `service.${action}`,
        targetId: svc.targetId,
        targetName: svc.target.name,
        detail: `${svc.name}: ${command}${svc.useSudo ? ' (sudo)' : ''}`,
        cmTicket,
      });
      let res: { stdout: string; stderr: string; code: number | null };
      try {
        res = await this.remote.run(conn, wrapped, { useSudo: svc.useSudo, timeoutMs: svc.timeoutSec * 1000 });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await this.audit.finish(entry.id, 'failed', msg);
        throw e;
      }
      const ok = res.code === 0;
      await this.audit.finish(
        entry.id,
        ok ? 'success' : 'failed',
        ok ? undefined : `exit ${res.code}: ${(res.stderr.trim() || res.stdout.trim()).slice(0, 1500)}`,
      );
      const status = await this.checkOne(conn, svc);
      return {
        service: svc.name,
        action,
        ok,
        exitCode: res.code,
        stdout: keepTail(res.stdout, MAX_OUTPUT),
        stderr: keepTail(res.stderr, MAX_OUTPUT),
        status,
      };
    } finally {
      this.locks.release(lockKey);
    }
  }

  /* ---------- จัดการ service (admin) ---------- */

  private data(dto: UpsertManagedServiceDto) {
    const d = {
      name: dto.name.trim(),
      description: clean(dto.description),
      startCommand: clean(dto.startCommand),
      stopCommand: clean(dto.stopCommand),
      restartCommand: clean(dto.restartCommand),
      statusCommand: clean(dto.statusCommand),
      useSudo: !!dto.useSudo,
      timeoutSec: dto.timeoutSec ?? 60,
    };
    if (!d.startCommand && !d.stopCommand && !d.restartCommand) {
      throw new BadRequestException('ต้องมีคำสั่ง start / stop / restart อย่างน้อย 1 คำสั่ง');
    }
    return d;
  }

  private describe(before: Record<string, unknown> | null, after: Record<string, unknown>) {
    const keys = ['name', 'description', 'startCommand', 'stopCommand', 'restartCommand', 'statusCommand', 'useSudo', 'timeoutSec'];
    const show = (v: unknown) => (v === null || v === undefined || v === '' ? '-' : String(v));
    if (!before) return keys.filter((k) => after[k] !== null && after[k] !== undefined).map((k) => `${k}: ${show(after[k])}`).join('\n');
    return keys
      .filter((k) => show(before[k]) !== show(after[k]))
      .map((k) => `${k}: ${show(before[k])} -> ${show(after[k])}`)
      .join('\n');
  }

  private async unique(targetId: number, name: string, exceptId?: number) {
    const dup = await this.prisma.managedService.findUnique({ where: { targetId_name: { targetId, name } } });
    if (dup && dup.id !== exceptId) throw new ConflictException(`มี service ชื่อ "${name}" บนเครื่องนี้แล้ว`);
  }

  async create(user: Jwt, targetId: number, dto: UpsertManagedServiceDto) {
    const t = await this.target(user, targetId);
    const d = this.data(dto);
    await this.unique(targetId, d.name);
    return this.audit.wrap(
      { userId: user.sub, operationType: 'service.config.create', targetId, targetName: t.name, detail: this.describe(null, d) },
      () => this.prisma.managedService.create({ data: { ...d, targetId } }),
    );
  }

  async update(user: Jwt, id: number, dto: UpsertManagedServiceDto) {
    const svc = await this.service(user, id);
    const d = this.data(dto);
    await this.unique(svc.targetId, d.name, id);
    const changes = this.describe(svc as unknown as Record<string, unknown>, d);
    return this.audit.wrap(
      {
        userId: user.sub,
        operationType: 'service.config.update',
        targetId: svc.targetId,
        targetName: svc.target.name,
        detail: `${svc.name}\n${changes || '(ไม่มีการเปลี่ยนแปลง)'}`,
      },
      () => this.prisma.managedService.update({ where: { id }, data: d }),
    );
  }

  async remove(user: Jwt, id: number) {
    const svc = await this.service(user, id);
    if (this.locks.isLocked(`svc:${id}`)) throw new ConflictException(`service "${svc.name}" กำลังทำงานอยู่`);
    return this.audit.wrap(
      {
        userId: user.sub,
        operationType: 'service.config.delete',
        targetId: svc.targetId,
        targetName: svc.target.name,
        detail: this.describe(null, svc as unknown as Record<string, unknown>),
      },
      async () => {
        // รายการไฟล์ config ของ service นี้ (ไฟล์บนเครื่องจริงไม่ถูกแตะ)
        await this.prisma.serviceConfig.deleteMany({ where: { targetId: svc.targetId, serviceName: managedKey(id) } });
        await this.prisma.managedService.delete({ where: { id } });
        return { deleted: true };
      },
    );
  }
}
