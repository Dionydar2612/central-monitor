import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { SshKeyService } from '../ssh-key/ssh-key.service';
import { SshExecService } from '../terminal/ssh-exec.service';

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function isSafeFilename(name: string): boolean {
  return name.length > 0 && !name.includes('/') && !name.includes('..');
}

@Injectable()
export class LogViewerService {
  constructor(
    private prisma: PrismaService,
    private sshKeyService: SshKeyService,
    private sshExecService: SshExecService,
    private audit: AuditService,
  ) {}

  listFoldersForTarget(targetId: number) {
    return this.prisma.logFolder.findMany({
      where: { targetId },
      orderBy: { label: 'asc' },
    });
  }

  async upsertFolder(userId: number, targetId: number, label: string, folderPath: string, filenamePattern?: string) {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    const old = await this.prisma.logFolder.findUnique({ where: { targetId_label: { targetId, label } } });
    const show = (f: string, p?: string | null) => `${f}${p ? `/${p}` : '/*'}`;
    return this.audit.wrap(
      {
        userId,
        operationType: 'logfolder.upsert',
        targetId,
        targetName: target?.name,
        detail: `${label}: ${old ? `${show(old.folderPath, old.filenamePattern)} -> ` : ''}${show(folderPath, filenamePattern)}`,
      },
      () =>
        this.prisma.logFolder.upsert({
          where: { targetId_label: { targetId, label } },
          update: { folderPath, filenamePattern: filenamePattern ?? null },
          create: { targetId, label, folderPath, filenamePattern: filenamePattern ?? null },
        }),
    );
  }

  async removeFolder(userId: number, targetId: number, label: string) {
    const old = await this.prisma.logFolder.findUnique({ where: { targetId_label: { targetId, label } } });
    if (!old) return { deleted: true };
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    return this.audit.wrap(
      {
        userId,
        operationType: 'logfolder.remove',
        targetId,
        targetName: target?.name,
        detail: `${label}: ${old.folderPath}${old.filenamePattern ? `/${old.filenamePattern}` : ''}`,
      },
      async () => {
        await this.prisma.logFolder.delete({ where: { id: old.id } });
        return { deleted: true };
      },
    );
  }

  private async getFolderOrThrow(targetId: number, label: string) {
    const folder = await this.prisma.logFolder.findUnique({
      where: { targetId_label: { targetId, label } },
    });
    if (!folder) throw new NotFoundException('Log folder not configured for this target');
    return folder;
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
    return {
      host: target.host,
      port: target.port,
      username: await this.sshKeyService.getRemoteUserForUserAndTarget(userId, targetId, target.sshUsername),
      privateKey,
      sudoPrefix,
      sudoPassword: sudoPassword ?? undefined,
    };
  }

  async listFiles(userId: number, targetId: number, label: string) {
    const folder = await this.getFolderOrThrow(targetId, label);
    const conn = await this.connectionParams(userId, targetId);

    const nameFilter = folder.filenamePattern ? ` -name ${shQuote(folder.filenamePattern)}` : '';
    const command = `${conn.sudoPrefix}find ${shQuote(folder.folderPath)} -maxdepth 1 -type f${nameFilter} -printf '%f\\t%s\\t%T@\\n'`;

    const result = await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command,
      sudoPassword: conn.sudoPassword,
    });

    if (result.code !== 0) {
      const message = result.stderr.trim() || result.stdout.trim() || `exit code ${result.code}`;
      throw new BadRequestException(`Failed to list log files: ${message.slice(0, 2000)}`);
    }

    const files = result.stdout
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .map((l) => {
        const [name, sizeStr, mtimeStr] = l.split('\t');
        return {
          name,
          size: Number(sizeStr),
          modifiedAt: new Date(Number(parseFloat(mtimeStr)) * 1000).toISOString(),
        };
      })
      .sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());

    return files;
  }

  // เลือกโฟลเดอร์ log: รายการโฟลเดอร์ / ไฟล์ใน path บนเครื่องปลายทาง (ใช้ SSH key ที่เลือกไว้ใน My SSH Keys)
  async browse(userId: number, targetId: number, path?: string) {
    let p = (path || '/var/log').trim().replace(/\/+$/, '') || '/';
    if (!p.startsWith('/') || p.includes('\0') || p.split('/').includes('..')) {
      throw new BadRequestException('path ต้องเป็น path เต็ม เช่น /var/log');
    }
    const conn = await this.connectionParams(userId, targetId);
    const q = shQuote(p);
    const command =
      `if [ -d ${q} ]; then ${conn.sudoPrefix}find ${q} -mindepth 1 -maxdepth 1 ` +
      `\\( -type d -printf 'd\\t%f\\t0\\t%T@\\n' \\) -o \\( -type f -printf 'f\\t%f\\t%s\\t%T@\\n' \\) 2>/dev/null | head -1000; ` +
      `else echo NOTDIR; fi`;
    const result = await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command,
      sudoPassword: conn.sudoPassword,
    });
    if (result.code !== 0) {
      const message = result.stderr.trim() || result.stdout.trim() || `exit code ${result.code}`;
      throw new BadRequestException(`อ่านโฟลเดอร์ไม่ได้: ${message.slice(0, 500)}`);
    }
    if (result.stdout.trim() === 'NOTDIR') throw new BadRequestException(`ไม่พบโฟลเดอร์ ${p}`);
    const dirs: { name: string }[] = [];
    const files: { name: string; size: number; modifiedAt: string }[] = [];
    for (const line of result.stdout.split('\n')) {
      const [kind, name, size, mtime] = line.split('\t');
      if (!name) continue;
      if (kind === 'd') dirs.push({ name });
      else if (kind === 'f') files.push({ name, size: Number(size) || 0, modifiedAt: new Date(parseFloat(mtime) * 1000).toISOString() });
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name));
    files.sort((a, b) => a.name.localeCompare(b.name));
    const parent = p === '/' ? null : p.slice(0, p.lastIndexOf('/')) || '/';
    return { path: p, parent, dirs, files };
  }

  async tailFile(userId: number, targetId: number, label: string, filename: string, lines: number) {
    if (!isSafeFilename(filename)) {
      throw new BadRequestException('Invalid filename');
    }
    const folder = await this.getFolderOrThrow(targetId, label);
    const conn = await this.connectionParams(userId, targetId);

    const fullPath = `${folder.folderPath.replace(/\/+$/, '')}/${filename}`;

    const result = await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command: `${conn.sudoPrefix}tail -n ${Number(lines)} ${shQuote(fullPath)}`,
      sudoPassword: conn.sudoPassword,
    });

    if (result.code !== 0) {
      const message = result.stderr.trim() || result.stdout.trim() || `exit code ${result.code}`;
      throw new BadRequestException(`Failed to read log file: ${message.slice(0, 2000)}`);
    }

    return { filename, content: result.stdout };
  }
}
