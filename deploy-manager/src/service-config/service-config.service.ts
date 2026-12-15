import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { assertOwner, ownerLabel } from '../common/config-owner';
import { FileChangeError, writeWithBackup } from '../common/file-change';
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

  // ชื่อที่แสดงใน audit: config: service "web-api"/app.env · config: web/env (compose service)
  private async head(serviceName: string, label: string) {
    return `config: ${await ownerLabel(this.prisma, serviceName)}/${label}`;
  }

  // userId = ผู้ทำรายการ (audit config.file.add) · ไม่ส่ง = นำเข้าอัตโนมัติจาก compose (บันทึกรวมครั้งเดียว)
  async addFile(targetId: number, serviceName: string, label: string, filePath: string, userId?: number) {
    await assertOwner(this.prisma, targetId, serviceName);
    const path = filePath.trim();
    if (!path.startsWith('/') || /[\r\n\0]/.test(path)) throw new BadRequestException('path ของไฟล์ต้องเป็น absolute path บรรทัดเดียว');
    const save = async () => {
      const config = await this.prisma.serviceConfig.upsert({
        where: { targetId_serviceName: { targetId, serviceName } },
        update: {},
        create: { targetId, serviceName },
      });
      return this.prisma.serviceConfigFile.upsert({
        where: { serviceConfigId_label: { serviceConfigId: config.id, label } },
        update: { filePath: path },
        create: { serviceConfigId: config.id, label, filePath: path },
      });
    };
    if (!userId) return save();
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    const old = (await this.get(targetId, serviceName))?.files.find((f) => f.label === label);
    return this.auditService.wrap(
      {
        userId,
        operationType: 'config.file.add',
        targetId,
        targetName: target?.name,
        detail: `${await this.head(serviceName, label)}\npath: ${old ? `${old.filePath} -> ${path}` : path}`,
      },
      save,
    );
  }

  async removeFile(targetId: number, serviceName: string, label: string, userId?: number) {
    const config = await this.getConfigWithFiles(targetId, serviceName);
    const file = config.files.find((f) => f.label === label);
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    const del = async () => {
      await this.prisma.serviceConfigFile
        .delete({ where: { serviceConfigId_label: { serviceConfigId: config.id, label } } })
        .catch(() => undefined);
      return { deleted: true };
    };
    if (!userId || !file) return del();
    return this.auditService.wrap(
      {
        userId,
        operationType: 'config.file.remove',
        targetId,
        targetName: target?.name,
        detail: `${await this.head(serviceName, label)}\npath: ${file.filePath} (เอาออกจากรายการ ไฟล์บนเครื่องไม่ถูกแตะ)`,
      },
      del,
    );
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
        detail: await this.head(serviceName, label),
        cmTicket,
      },
      (ctx) => this.writeFileContentRaw(userId, targetId, serviceName, label, content, ctx),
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
    ctx: { setDetail: (d: string) => void },
    restoredFrom?: string,
  ) {
    const config = await this.getConfigWithFiles(targetId, serviceName);
    const file = this.findFileOrThrow(config, label);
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
      const r = await writeWithBackup({
        run,
        sudoPrefix: conn.sudoPrefix,
        path: file.filePath,
        content,
        head: await this.head(serviceName, label),
        restoredFrom,
      });
      ctx.setDetail(r.lines.join('\n'));
      return { label, backupPath: r.backupPath, saved: true };
    } catch (e) {
      if (e instanceof FileChangeError) ctx.setDetail(e.auditLines.join('\n'));
      throw e;
    }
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
        detail: `${await this.head(serviceName, label)}\nrestored from: ${backupPath}`,
        cmTicket,
      },
      async (ctx) => {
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
        return this.writeFileContentRaw(userId, targetId, serviceName, label, readResult.stdout, ctx, backupPath);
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

    if (!backupPath.startsWith(`${file.filePath}.bak.`) || /[\r\n]|\/\.\.\//.test(backupPath)) {
      throw new BadRequestException('Invalid backup path for this file');
    }

    const conn = await this.connectionParams(userId, targetId);
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    return this.auditService.wrap(
      {
        userId,
        operationType: 'config.backup.delete',
        targetId,
        targetName: target?.name,
        detail: `${await this.head(serviceName, label)}\nfile: ${file.filePath}\nbackup deleted: ${backupPath}`,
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

  // Config Files เบื้องต้นจาก Central: เครื่อง (ซิงก์จาก Central) + compose ที่เลือกไว้ในหน้า Hosts
  //   docker compose config --format json บนเครื่องปลายทาง -> ทุก service: ไฟล์ compose + env_file + ไฟล์ config ที่ bind mount
  //   เพิ่มเฉพาะที่ยังไม่มี (ไม่ลบ / ไม่ทับที่ตั้งเอง)
  async importFromCompose(jwtUser: { sub: number; username?: string; email?: string }, targetId: number) {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    if (!target) throw new NotFoundException('Target machine not found');
    if (!target.composeFilePath) {
      throw new BadRequestException('ยังไม่ได้เลือก compose ของเครื่องนี้ (หน้า Hosts > เลือก compose)');
    }
    const conn = await this.connectionParams(jwtUser.sub, targetId);
    const compose = target.composeFilePath;
    const dir = compose.slice(0, compose.lastIndexOf('/')) || '/';
    const result = await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command: `${conn.sudoPrefix}docker compose -f ${shQuote(compose)} config --format json; echo; ` +
        `if [ -f ${shQuote(dir + '/.env')} ]; then echo HAS_DOTENV; fi`,
      sudoPassword: conn.sudoPassword,
    });
    const out = result.stdout;
    const start = out.indexOf('{');
    const end = out.lastIndexOf('}');
    let cfg: { services?: Record<string, { env_file?: (string | { path: string })[]; volumes?: { type?: string; source?: string }[] }> };
    try {
      cfg = JSON.parse(out.slice(start, end + 1));
    } catch {
      throw new BadRequestException(`อ่าน compose ไม่ได้: ${(result.stderr.trim() || out.trim() || 'unknown error').slice(0, 500)}`);
    }
    const CONFIG_EXT = /\.(env|conf|cfg|cnf|ini|ya?ml|json|properties|toml|xml|php|js|sh)$|(^|\/)\.env[^/]*$/i;
    const base = (f: string) => f.slice(f.lastIndexOf('/') + 1) || f;
    let services = 0;
    let added = 0;
    for (const [name, svc] of Object.entries(cfg.services ?? {})) {
      const files: { label: string; path: string }[] = [{ label: base(compose), path: compose }];
      if (out.includes('HAS_DOTENV')) files.push({ label: '.env (project)', path: `${dir}/.env` });
      for (const e of svc.env_file ?? []) {
        const path = typeof e === 'string' ? e : e?.path;
        if (path) files.push({ label: base(path), path });
      }
      for (const v of svc.volumes ?? []) {
        if (v.type === 'bind' && v.source && CONFIG_EXT.test(v.source)) files.push({ label: base(v.source), path: v.source });
      }
      const existing = await this.prisma.serviceConfig.findUnique({
        where: { targetId_serviceName: { targetId, serviceName: name } },
        include: { files: true },
      });
      const usedLabels = new Set(existing?.files.map((f) => f.label) ?? []);
      const usedPaths = new Set(existing?.files.map((f) => f.filePath) ?? []);
      services++;
      for (const f of files) {
        if (usedPaths.has(f.path)) continue;
        let label = f.label.slice(0, 80);
        for (let i = 2; usedLabels.has(label); i++) label = `${f.label.slice(0, 76)} (${i})`;
        await this.addFile(targetId, name, label, f.path);
        usedLabels.add(label);
        usedPaths.add(f.path);
        added++;
      }
    }
    if (!services) throw new BadRequestException('ไม่พบ service ใน compose');
    if (added) {
      const row = await this.auditService.start({
        userId: jwtUser.sub,
        operationType: 'config.file.add',
        targetId,
        targetName: target.name,
        detail: `นำเข้าจาก compose ${compose}: ${added} ไฟล์ / ${services} service`,
      });
      await this.auditService.finish(row.id, 'success');
    }
    return { services, added, compose };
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
    const username = await this.sshKeyService.getRemoteUserForUserAndTarget(userId, targetId, target.sshUsername);
    return { host: target.host, port: target.port, username, privateKey, sudoPrefix, sudoPassword: sudoPassword ?? undefined };
  }
}
