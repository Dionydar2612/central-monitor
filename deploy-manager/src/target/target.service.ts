import { BadGatewayException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { SshKeyService } from '../ssh-key/ssh-key.service';
import { SshExecService } from '../terminal/ssh-exec.service';

// เครื่อง Linux (SSH) จาก Central Monitor (central-api GET /api/internal/ssh-hosts)
interface CentralHost {
  name: string;
  host: string;
  port: number;
  user: string;
  group: string;
  logs?: { name: string; path: string }[];
}

interface SyncState {
  at: number;
  ok: boolean;
  error: string;
  count: number;
  names: string[] | null; // null = ยังไม่เคยซิงก์สำเร็จ
}

const SYNC_MAX_AGE_MS = 60_000;

// log path ของ Central (เช่น /var/log/app/*.log) -> โฟลเดอร์ + รูปแบบชื่อไฟล์ของ Log Folders
function splitLogPath(path: string): { folderPath: string; filenamePattern: string } | null {
  const p = (path || '').trim();
  const i = p.lastIndexOf('/');
  if (!p.startsWith('/') || i <= 0 || i === p.length - 1) return null;
  const folderPath = p.slice(0, i);
  if (/[*?[]/.test(folderPath)) return null; // wildcard ในชื่อโฟลเดอร์ ใช้กับ Log Folders ไม่ได้
  return { folderPath, filenamePattern: p.slice(i + 1) };
}

@Injectable()
export class TargetService {
  private state: SyncState = { at: 0, ok: false, error: '', count: 0, names: null };
  private central = new Map<string, CentralHost>();
  private syncing: Promise<void> | null = null;

  constructor(
    private prisma: PrismaService,
    private sshKeyService: SshKeyService,
    private sshExec: SshExecService,
    private audit: AuditService,
  ) {}

  private static FIELDS = ['name', 'host', 'port', 'sshUsername', 'composeFilePath'] as const;

  // audit: เฉพาะ field ที่เปลี่ยน (เดิม -> ใหม่)
  private diff(before: Record<string, unknown> | null, after: Record<string, unknown>) {
    const show = (v: unknown) => (v === null || v === undefined || v === '' ? '-' : String(v));
    return TargetService.FIELDS.filter((k) => k in after && (!before || show(before[k]) !== show(after[k])))
      .map((k) => (before ? `${k}: ${show(before[k])} -> ${show(after[k])}` : `${k}: ${show(after[k])}`))
      .join('\n');
  }

  create(
    userId: number,
    data: {
      name: string;
      host: string;
      port?: number;
      sshUsername: string;
      composeFilePath?: string;
    },
  ) {
    const d = { ...data, port: data.port ?? 22 };
    return this.audit.wrap(
      { userId, operationType: 'target.create', targetName: d.name, detail: this.diff(null, d) },
      () => this.prisma.target.create({ data: d }),
    );
  }

  async update(
    userId: number,
    id: number,
    data: Partial<{
      name: string;
      host: string;
      port: number;
      sshUsername: string;
      composeFilePath: string;
    }>,
  ) {
    const before = await this.prisma.target.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Target machine not found');
    const changes = this.diff(before as unknown as Record<string, unknown>, data);
    return this.audit.wrap(
      { userId, operationType: 'target.update', targetId: id, targetName: before.name, detail: changes || '(ไม่มีการเปลี่ยนแปลง)' },
      () => this.prisma.target.update({ where: { id }, data }),
    );
  }

  // รายการเครื่อง + ซิงก์จาก Central ถ้าเกิน 1 นาทีแล้ว
  // inCentral: true / false = ยังอยู่ใน Central ไหม (เฉพาะเครื่องที่มาจาก Central) · null = ไม่ทราบ
  // myAccess: ผู้ใช้คนนี้เข้าเครื่องด้วย user / key อะไร (My SSH Keys) -> แสดงในหน้า Hosts
  // machines: เครื่องที่ผู้ใช้เห็น (Central > User Management) null / ไม่ส่ง = ทุกเครื่อง
  async findAll(userId?: number, machines?: string[] | null) {
    if (Date.now() - this.state.at > SYNC_MAX_AGE_MS) {
      await this.sync().catch(() => undefined);
    }
    const all = await this.prisma.target.findMany({ orderBy: { name: 'asc' } });
    const rows = Array.isArray(machines) ? all.filter((t) => machines.includes(t.name)) : all;
    const names = this.state.names;
    const mine = userId ? await this.sshKeyService.summaryForUser(userId, rows).catch(() => ({}) as Record<number, never>) : {};
    // หน้า Hosts: เครื่องนี้มี compose / service / script กี่รายการ
    const counts = await this.prisma.target.findMany({
      where: { id: { in: rows.map((t) => t.id) } },
      select: { id: true, _count: { select: { managedServices: true, scripts: true } } },
    });
    const count = new Map(counts.map((c) => [c.id, c._count]));
    return rows.map((t) => ({
      ...t,
      hasCompose: !!t.composeFilePath,
      serviceCount: count.get(t.id)?.managedServices ?? 0,
      scriptCount: count.get(t.id)?.scripts ?? 0,
      inCentral: t.source === 'central' && names ? names.includes(t.name) : null,
      centralGroup: this.central.get(t.name)?.group ?? null,
      myAccess: (mine as Record<number, unknown>)[t.id] ?? null,
    }));
  }

  async remove(userId: number, id: number) {
    const t = await this.prisma.target.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Target machine not found');
    return this.audit.wrap(
      { userId, operationType: 'target.delete', targetId: id, targetName: t.name, detail: this.diff(null, t as unknown as Record<string, unknown>) },
      () => this.prisma.target.delete({ where: { id } }),
    );
  }

  /* ---------- ซิงก์เครื่องจาก Central Monitor ---------- */

  syncStatus() {
    const configured = !!(process.env.CENTRAL_API_URL && process.env.CENTRAL_API_TOKEN);
    return {
      configured,
      ok: this.state.ok,
      at: this.state.at ? new Date(this.state.at).toISOString() : null,
      error: this.state.error || null,
      count: this.state.count,
    };
  }

  private async fetchCentral(): Promise<CentralHost[]> {
    const url = process.env.CENTRAL_API_URL;
    const token = process.env.CENTRAL_API_TOKEN;
    if (!url || !token) {
      throw new BadGatewayException('ยังไม่ได้เชื่อมกับ Central Monitor (DEPLOY_CENTRAL_TOKEN ใน docker/.env)');
    }
    try {
      const res = await fetch(`${url.replace(/\/$/, '')}/api/internal/ssh-hosts`, {
        headers: { 'X-Central-Token': token },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as CentralHost[];
    } catch (e) {
      throw new BadGatewayException(
        `อ่านรายชื่อเครื่องจาก Central Monitor ไม่ได้: ${e instanceof Error ? e.message : e}`,
      );
    }
  }

  // เครื่องใน Central = Host ที่นี่ (ชื่อตรงกัน -> ใช้ host / port / user ตาม Central)
  // เครื่องใหม่ได้ Log Folders ตาม log ที่ Central ดึงอยู่ด้วย · เครื่องที่ถูกลบใน Central ไม่ลบที่นี่ (แสดงว่าไม่พบใน Central)
  sync(): Promise<void> {
    if (this.syncing) return this.syncing;
    this.syncing = (async () => {
      try {
        const rows = await this.fetchCentral();
        const mine = await this.prisma.target.findMany();
        for (const r of rows) {
          if (!r.name || !r.host) continue;
          const sshUsername = r.user || 'root';
          const port = Number(r.port) || 22;
          const t = mine.find((x) => x.name === r.name);
          if (!t) {
            const created = await this.prisma.target.create({
              data: { name: r.name, host: r.host, port, sshUsername, source: 'central' },
            });
            await this.addLogFolders(created.id, r.logs ?? []);
          } else if (
            t.source !== 'central' ||
            t.host !== r.host ||
            t.port !== port ||
            t.sshUsername !== sshUsername
          ) {
            await this.prisma.target.update({
              where: { id: t.id },
              data: { host: r.host, port, sshUsername, source: 'central' },
            });
          }
        }
        this.central = new Map(rows.map((r) => [r.name, r]));
        this.state = { at: Date.now(), ok: true, error: '', count: rows.length, names: rows.map((r) => r.name) };
      } catch (e) {
        this.state = {
          ...this.state,
          at: Date.now(),
          ok: false,
          error: e instanceof Error ? e.message : String(e),
        };
        throw e;
      } finally {
        this.syncing = null;
      }
    })();
    return this.syncing;
  }

  // log ของ Central ที่ยังไม่มีใน Log Folders ของเครื่องนี้
  private async logCandidates(targetId: number, logs: { name: string; path: string }[]) {
    const have = await this.prisma.logFolder.findMany({ where: { targetId } });
    const out: { label: string; folderPath: string; filenamePattern: string }[] = [];
    for (const l of logs) {
      const p = splitLogPath(l.path);
      if (!p) continue;
      if (have.some((h) => h.folderPath === p.folderPath && (h.filenamePattern ?? '') === p.filenamePattern)) continue;
      if (out.some((o) => o.folderPath === p.folderPath && o.filenamePattern === p.filenamePattern)) continue;
      let label = (l.name || p.filenamePattern).slice(0, 60);
      for (let i = 2; have.some((h) => h.label === label) || out.some((o) => o.label === label); i++) {
        label = `${(l.name || p.filenamePattern).slice(0, 56)} (${i})`;
      }
      out.push({ label, ...p });
    }
    return out;
  }

  private async addLogFolders(targetId: number, logs: { name: string; path: string }[]) {
    const items = await this.logCandidates(targetId, logs);
    for (const it of items) {
      await this.prisma.logFolder.create({ data: { targetId, ...it } });
    }
    return items.length;
  }

  // ปุ่ม "เพิ่ม Log Folders จาก Central" ในผลตรวจเครื่อง
  async addCentralLogFolders(id: number) {
    const t = await this.prisma.target.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Target machine not found');
    if (!this.central.size) await this.sync();
    return { added: await this.addLogFolders(id, this.central.get(t.name)?.logs ?? []) };
  }

  /* ---------- ตรวจเครื่อง: SSH / docker / compose ที่รันอยู่ (อ่านอย่างเดียว) ---------- */

  async check(id: number, userId: number) {
    const t = await this.prisma.target.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Target machine not found');
    const central = this.central.get(t.name);
    const logCandidates = central ? await this.logCandidates(t.id, central.logs ?? []) : [];
    const base = { target: t.name, composeFilePath: t.composeFilePath, logCandidates };

    let privateKey: string;
    try {
      privateKey = await this.sshKeyService.getDecryptedPrivateKeyForUserAndTarget(userId, t.id);
    } catch {
      return { ...base, ssh: { ok: false, error: 'ยังไม่มี SSH key สำหรับเครื่องนี้ (ใส่ที่ My SSH Key)' } };
    }

    const script = [
      'echo "CM_USER=$(id -un)"',
      'echo "CM_GROUPS=$(id -Gn)"',
      'if command -v docker >/dev/null 2>&1; then',
      "  v=$(docker version --format '{{.Server.Version}}' 2>&1); echo \"CM_DOCKER=$?|$(echo \"$v\" | head -1)\"",
      '  echo "CM_COMPOSE=$(docker compose version --short 2>/dev/null)"',
      "  echo CM_LS_BEGIN; docker compose ls -a --format json 2>/dev/null; echo; echo CM_LS_END",
      'else echo "CM_DOCKER=127|not installed"; fi',
    ].join('\n');

    let out: string;
    try {
      const r = await this.sshExec.exec({
        host: t.host,
        port: t.port,
        username: await this.sshKeyService.getRemoteUserForUserAndTarget(userId, t.id, t.sshUsername),
        privateKey,
        command: script,
        timeoutMs: 20000,
      });
      out = r.stdout;
    } catch (e) {
      return { ...base, ssh: { ok: false, error: e instanceof Error ? e.message : String(e) } };
    }

    const line = (k: string) => (out.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1] ?? '';
    const [dcode, ...drest] = line('CM_DOCKER').split('|');
    const dmsg = drest.join('|').trim();
    const dockerOk = dcode === '0';
    let projects: { name: string; status: string; file: string }[] = [];
    const ls = out.split('CM_LS_BEGIN')[1]?.split('CM_LS_END')[0]?.trim();
    if (ls) {
      try {
        projects = (JSON.parse(ls) as { Name: string; Status: string; ConfigFiles: string }[]).map((p) => ({
          name: p.Name,
          status: p.Status,
          file: String(p.ConfigFiles || '').split(',')[0].trim(),
        }));
      } catch {
        projects = [];
      }
    }
    return {
      ...base,
      ssh: { ok: true, user: line('CM_USER'), groups: line('CM_GROUPS') },
      docker: {
        ok: dockerOk,
        version: dockerOk ? dmsg : null,
        error: dockerOk
          ? null
          : dcode === '127'
            ? 'ไม่มี docker บนเครื่องนี้'
            : /permission denied/i.test(dmsg)
              ? `user ${line('CM_USER')} ไม่มีสิทธิ์ใช้ docker (ต้องอยู่กลุ่ม docker)`
              : dmsg || 'docker ใช้งานไม่ได้',
      },
      compose: line('CM_COMPOSE') || null,
      projects,
    };
  }

  // ที่อยู่ Central Monitor สำหรับลิงก์ "เปิดใน Central"
  meta() {
    return {
      centralUrl: (process.env.CENTRAL_PUBLIC_URL || '').trim(),
      centralPort: Number(process.env.CENTRAL_WEB_PORT) || 8090,
    };
  }
}
