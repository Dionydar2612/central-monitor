import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

function sanitizeLabel(label: string): string {
  return label.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60);
}

function resolveDbPath(): string {
  const raw = process.env.DATABASE_URL ?? 'file:./dev.db';
  const withoutPrefix = raw.replace(/^file:/, '');
  return path.resolve(process.cwd(), withoutPrefix);
}

// Backups live next to the db file itself (not cwd) so they always end up on
// the same persistent volume as dev.db, wherever that volume is mounted.
function backupDir(): string {
  return path.join(path.dirname(resolveDbPath()), 'system-backups');
}

const BACKUP_PREFIX = 'dev.db.bak.';

@Injectable()
export class SystemBackupService {
  private busy = false;

  constructor(
    private prisma: PrismaService,
    private auditService: AuditService,
  ) {}

  private acquire() {
    if (this.busy) {
      throw new ConflictException('มีการ backup/restore กำลังทำงานอยู่ กรุณารอสักครู่แล้วลองใหม่');
    }
    this.busy = true;
  }

  private release() {
    this.busy = false;
  }

  private ensureBackupDir() {
    fs.mkdirSync(backupDir(), { recursive: true });
  }

  list() {
    this.ensureBackupDir();
    return fs
      .readdirSync(backupDir())
      .filter((f) => f.startsWith(BACKUP_PREFIX))
      .map((fileName) => {
        const fullPath = path.join(backupDir(), fileName);
        const stat = fs.statSync(fullPath);
        const rest = fileName.slice(BACKUP_PREFIX.length);
        const [timestamp, ...labelParts] = rest.split('.');
        return {
          fileName,
          timestamp,
          label: labelParts.join('.') || null,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  async createBackup(userId: number, label?: string) {
    this.acquire();
    try {
      return await this.auditService.wrap(
        { userId, operationType: 'system.backup.create', detail: label ?? undefined },
        async () => {
          this.ensureBackupDir();
          const dbPath = resolveDbPath();
          if (!fs.existsSync(dbPath)) {
            throw new NotFoundException(`ไม่พบไฟล์ฐานข้อมูลของระบบที่ ${dbPath}`);
          }

          await this.prisma.$executeRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE);').catch(() => undefined);

          const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
          const safeLabel = label ? sanitizeLabel(label) : '';
          const fileName = `${BACKUP_PREFIX}${timestamp}${safeLabel ? `.${safeLabel}` : ''}`;
          const destPath = path.join(backupDir(), fileName);

          fs.copyFileSync(dbPath, destPath);

          const stat = fs.statSync(destPath);
          return { fileName, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() };
        },
      );
    } finally {
      this.release();
    }
  }

  private resolveBackupPath(fileName: string): string {
    if (
      !fileName.startsWith(BACKUP_PREFIX) ||
      fileName.includes('/') ||
      fileName.includes('..') ||
      fileName.includes('\\')
    ) {
      throw new BadRequestException('ชื่อไฟล์ backup ไม่ถูกต้อง');
    }
    const fullPath = path.join(backupDir(), fileName);
    if (!fs.existsSync(fullPath)) {
      throw new NotFoundException('ไม่พบไฟล์ backup นี้');
    }
    return fullPath;
  }

  async restore(userId: number, fileName: string, cmTicket: string) {
    this.acquire();
    try {
      const backupPath = this.resolveBackupPath(fileName);
      const dbPath = resolveDbPath();

      this.ensureBackupDir();
      const safetyName = `${BACKUP_PREFIX}${new Date()
        .toISOString()
        .replace(/[:.]/g, '-')}.pre-restore-safety`;
      if (fs.existsSync(dbPath)) {
        fs.copyFileSync(dbPath, path.join(backupDir(), safetyName));
      }

      let errorMessage: string | undefined;
      try {
        await this.prisma.$executeRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE);').catch(() => undefined);
        fs.copyFileSync(backupPath, dbPath);
      } catch (e) {
        errorMessage = e instanceof Error ? e.message : String(e);
      }

      try {
        const entry = await this.auditService.start({
          userId,
          operationType: 'system.restore',
          detail: `restored from ${fileName} (safety backup: ${safetyName})`,
          cmTicket,
        });
        await this.auditService.finish(entry.id, errorMessage ? 'failed' : 'success', errorMessage);
      } catch {
        // Best-effort only — never let audit logging itself mask the real restore result.
      }

      if (errorMessage) {
        throw new InternalServerErrorException(`กู้คืนไฟล์ล้มเหลว: ${errorMessage}`);
      }

      return {
        restored: true,
        safetyBackupFileName: safetyName,
        note: 'กู้คืนไฟล์ฐานข้อมูลเรียบร้อย — ต้อง restart backend process ด้วยตนเองเพื่อให้มีผลจริง',
      };
    } finally {
      this.release();
    }
  }

  deleteBackup(fileName: string) {
    const fullPath = this.resolveBackupPath(fileName);
    fs.unlinkSync(fullPath);
    return { deleted: true };
  }
}
