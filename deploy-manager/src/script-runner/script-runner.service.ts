import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { scriptKey } from '../common/config-owner';
import { keepTail, shQuote } from '../common/shell';
import { PrismaService } from '../prisma/prisma.service';
import { ActionLockService } from '../remote-command/action-lock.service';
import { RemoteCommandService } from '../remote-command/remote-command.service';
import { UpsertScriptDto } from './dto/script.dto';

const MAX_LOG = 1_000_000;   // เก็บ log ท้ายสุดไม่เกินนี้ (ตัวอักษร)
const FLUSH_MS = 1000;       // เขียน log ลงฐานข้อมูลระหว่างรัน (หน้าเว็บ poll ดู)

type Jwt = { sub: number; role?: string; machines?: string[] | null };

function clean(v?: string | null): string | null {
  const t = (v ?? '').trim();
  return t ? t : null;
}

@Injectable()
export class ScriptRunnerService implements OnModuleInit {
  private readonly logger = new Logger('ScriptRunner');

  constructor(
    private prisma: PrismaService,
    private remote: RemoteCommandService,
    private locks: ActionLockService,
    private audit: AuditService,
  ) {}

  // backend เริ่มใหม่: job ที่ค้าง running (ตัดไประหว่างรัน) -> failed
  async onModuleInit() {
    const r = await this.prisma.scriptJob.updateMany({
      where: { status: 'running' },
      data: { status: 'failed', finishedAt: new Date(), log: '(backend เริ่มทำงานใหม่ระหว่างที่ script รันอยู่ - ไม่ทราบผล)' },
    });
    if (r.count) this.logger.warn(`${r.count} script job(s) ค้าง running -> failed`);
  }

  private async target(user: Jwt, targetId: number) {
    const t = await this.prisma.target.findUnique({ where: { id: targetId } });
    if (!t) throw new NotFoundException('Target machine not found');
    this.remote.assertMachine(user, t.name);
    return t;
  }

  private async script(user: Jwt, id: number) {
    const s = await this.prisma.scriptDefinition.findUnique({ where: { id }, include: { target: true } });
    if (!s) throw new NotFoundException('ไม่พบ script นี้');
    this.remote.assertMachine(user, s.target.name);
    return s;
  }

  async list(user: Jwt, targetId: number) {
    await this.target(user, targetId);
    const rows = await this.prisma.scriptDefinition.findMany({
      where: { targetId },
      orderBy: { label: 'asc' },
      include: { jobs: { orderBy: { startedAt: 'desc' }, take: 1, select: { id: true, status: true, exitCode: true, startedAt: true, finishedAt: true } } },
    });
    const configs = await this.prisma.serviceConfig.findMany({
      where: { targetId, serviceName: { in: rows.map((r) => scriptKey(r.id)) } },
      include: { _count: { select: { files: true } } },
    });
    const files = new Map(configs.map((c) => [c.serviceName, c._count.files]));
    return {
      access: await this.remote.access(user.sub, targetId),
      items: rows.map(({ jobs, ...r }) => ({
        ...r,
        lastJob: jobs[0] ?? null,
        configKey: scriptKey(r.id),
        configFiles: files.get(scriptKey(r.id)) ?? 0,
        running: this.locks.isLocked(`script:${r.id}`),
      })),
    };
  }

  async run(user: Jwt, id: number, cmTicket: string) {
    const s = await this.script(user, id);
    const lockKey = `script:${s.id}`;
    this.locks.acquire(lockKey, `script "${s.label}" กำลังรันอยู่ (รอให้เสร็จก่อน)`);
    try {
      const conn = await this.remote.connect(user.sub, s.targetId);
      const command = this.remote.wrap(conn, shQuote(s.scriptPath), s.useSudo, s.workingDir);
      const job = await this.prisma.scriptJob.create({ data: { scriptId: s.id, userId: user.sub, cmTicket, status: 'running' } });
      const entry = await this.audit.start({
        userId: user.sub,
        operationType: 'script.run',
        targetId: s.targetId,
        targetName: s.target.name,
        detail: `${s.label}: ${s.scriptPath}${s.workingDir ? ` (cd ${s.workingDir})` : ''}${s.useSudo ? ' (sudo)' : ''} · job #${job.id}`,
        cmTicket,
      });
      // รันเบื้องหลัง (อาจนานหลายนาที) หน้าเว็บ poll GET /script-jobs/:id
      this.runAsync(job.id, entry.id, conn, command, s.useSudo, s.timeoutMin, lockKey).catch((e) =>
        this.logger.error(`job ${job.id}: ${e instanceof Error ? e.message : e}`),
      );
      return { jobId: job.id };
    } catch (e) {
      this.locks.release(lockKey);
      throw e;
    }
  }

  private async runAsync(
    jobId: number,
    auditId: number,
    conn: Awaited<ReturnType<RemoteCommandService['connect']>>,
    command: string,
    useSudo: boolean,
    timeoutMin: number,
    lockKey: string,
  ) {
    let log = '';
    let dirty = false;
    const timer = setInterval(() => {
      if (!dirty) return;
      dirty = false;
      this.prisma.scriptJob.update({ where: { id: jobId }, data: { log: keepTail(log, MAX_LOG) } }).catch(() => undefined);
    }, FLUSH_MS);
    try {
      const res = await this.remote.run(conn, command, {
        useSudo,
        timeoutMs: timeoutMin * 60_000,
        onData: (chunk) => {
          log += chunk;
          if (log.length > MAX_LOG * 2) log = log.slice(log.length - MAX_LOG);
          dirty = true;
        },
      });
      const ok = res.code === 0;
      clearInterval(timer);
      await this.prisma.scriptJob.update({
        where: { id: jobId },
        data: { status: ok ? 'success' : 'failed', exitCode: res.code, log: keepTail(log, MAX_LOG), finishedAt: new Date() },
      });
      await this.audit.finish(auditId, ok ? 'success' : 'failed', ok ? undefined : `exit ${res.code}: ${log.trim().slice(-1500)}`);
    } catch (e) {
      // timeout: ตัดการเชื่อมต่อ SSH แล้วบันทึก failed (ไม่ได้สั่ง kill process บนเครื่องแยก)
      clearInterval(timer);
      const msg = e instanceof Error ? e.message : String(e);
      log += `${log && !log.endsWith('\n') ? '\n' : ''}[Deploy Manager] ${msg}\n`;
      await this.prisma.scriptJob.update({
        where: { id: jobId },
        data: { status: 'failed', log: keepTail(log, MAX_LOG), finishedAt: new Date() },
      });
      await this.audit.finish(auditId, 'failed', msg);
    } finally {
      clearInterval(timer);
      this.locks.release(lockKey);
    }
  }

  async job(user: Jwt, jobId: number) {
    const j = await this.prisma.scriptJob.findUnique({
      where: { id: jobId },
      include: { script: { include: { target: true } }, user: { select: { email: true, displayName: true, centralUsername: true } } },
    });
    if (!j) throw new NotFoundException('ไม่พบ job นี้');
    this.remote.assertMachine(user, j.script.target.name);
    const { script, ...rest } = j;
    return { ...rest, script: { id: script.id, label: script.label, scriptPath: script.scriptPath, targetName: script.target.name } };
  }

  async jobs(user: Jwt, scriptId: number) {
    await this.script(user, scriptId);
    return this.prisma.scriptJob.findMany({
      where: { scriptId },
      orderBy: { startedAt: 'desc' },
      take: 50,
      select: {
        id: true,
        status: true,
        exitCode: true,
        cmTicket: true,
        startedAt: true,
        finishedAt: true,
        user: { select: { email: true, displayName: true, centralUsername: true } },
      },
    });
  }

  /* ---------- จัดการ script (admin) ---------- */

  private data(dto: UpsertScriptDto) {
    return {
      label: dto.label.trim(),
      description: clean(dto.description),
      scriptPath: dto.scriptPath.trim(),
      workingDir: clean(dto.workingDir),
      useSudo: !!dto.useSudo,
      timeoutMin: dto.timeoutMin ?? 30,
    };
  }

  private describe(before: Record<string, unknown> | null, after: Record<string, unknown>) {
    const keys = ['label', 'description', 'scriptPath', 'workingDir', 'useSudo', 'timeoutMin'];
    const show = (v: unknown) => (v === null || v === undefined || v === '' ? '-' : String(v));
    if (!before) return keys.filter((k) => after[k] !== null && after[k] !== undefined).map((k) => `${k}: ${show(after[k])}`).join('\n');
    return keys
      .filter((k) => show(before[k]) !== show(after[k]))
      .map((k) => `${k}: ${show(before[k])} -> ${show(after[k])}`)
      .join('\n');
  }

  private async unique(targetId: number, label: string, exceptId?: number) {
    const dup = await this.prisma.scriptDefinition.findUnique({ where: { targetId_label: { targetId, label } } });
    if (dup && dup.id !== exceptId) throw new ConflictException(`มี script ชื่อ "${label}" บนเครื่องนี้แล้ว`);
  }

  async create(user: Jwt, targetId: number, dto: UpsertScriptDto) {
    const t = await this.target(user, targetId);
    const d = this.data(dto);
    if (!d.scriptPath.startsWith('/')) throw new BadRequestException('Script path ต้องเป็น absolute path');
    await this.unique(targetId, d.label);
    return this.audit.wrap(
      { userId: user.sub, operationType: 'script.config.create', targetId, targetName: t.name, detail: this.describe(null, d) },
      () => this.prisma.scriptDefinition.create({ data: { ...d, targetId } }),
    );
  }

  async update(user: Jwt, id: number, dto: UpsertScriptDto) {
    const s = await this.script(user, id);
    const d = this.data(dto);
    await this.unique(s.targetId, d.label, id);
    const changes = this.describe(s as unknown as Record<string, unknown>, d);
    return this.audit.wrap(
      {
        userId: user.sub,
        operationType: 'script.config.update',
        targetId: s.targetId,
        targetName: s.target.name,
        detail: `${s.label}\n${changes || '(ไม่มีการเปลี่ยนแปลง)'}`,
      },
      () => this.prisma.scriptDefinition.update({ where: { id }, data: d }),
    );
  }

  async remove(user: Jwt, id: number) {
    const s = await this.script(user, id);
    if (this.locks.isLocked(`script:${id}`)) throw new ConflictException(`script "${s.label}" กำลังรันอยู่`);
    return this.audit.wrap(
      {
        userId: user.sub,
        operationType: 'script.config.delete',
        targetId: s.targetId,
        targetName: s.target.name,
        detail: this.describe(null, s as unknown as Record<string, unknown>),
      },
      async () => {
        await this.prisma.serviceConfig.deleteMany({ where: { targetId: s.targetId, serviceName: scriptKey(id) } });
        await this.prisma.scriptDefinition.delete({ where: { id } });
        return { deleted: true };
      },
    );
  }
}
