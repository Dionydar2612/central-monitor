import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as sshpk from 'sshpk';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { SshExecError, SshExecService, SUDO_PROMPT } from '../terminal/ssh-exec.service';

// user บนเครื่องปลายทาง: ตัวอักษร ตัวเลข . _ - @ (domain user เช่น user@CORP.LOCAL) ห้ามขึ้นต้นด้วย - (กันแทรก option ของ ssh)
export const REMOTE_USER_RE = /^[A-Za-z0-9._@][A-Za-z0-9._@-]{0,63}\$?$/;
function cleanRemoteUser(v?: string | null): string | null {
  const u = (v ?? '').trim();
  if (!u) return null;
  if (!REMOTE_USER_RE.test(u)) throw new BadRequestException(`ชื่อ user บนเครื่องไม่ถูกต้อง: ${u} (ใช้ได้ A-Z a-z 0-9 . _ - @ และห้ามขึ้นต้นด้วย -)`);
  return u;
}

const ALGORITHM = 'aes-256-gcm';
const VALID_SUDO_MODES = ['none', 'nopasswd', 'password'];

function getEncryptionKey(): Buffer {
  const secret = process.env.SSH_KEY_ENCRYPTION_SECRET;
  if (!secret) {
    throw new Error('SSH_KEY_ENCRYPTION_SECRET is not set');
  }
  return crypto.createHash('sha256').update(secret).digest();
}

function encrypt(plainText: string): string {
  const iv = crypto.randomBytes(12);
  const key = getEncryptionKey();
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, encrypted]).toString('base64');
}

function decrypt(payload: string): string {
  const key = getEncryptionKey();
  const raw = Buffer.from(payload, 'base64');
  const iv = raw.subarray(0, 12);
  const authTag = raw.subarray(12, 28);
  const encrypted = raw.subarray(28);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

@Injectable()
export class SshKeyService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private sshExec: SshExecService,
  ) {}

  // user ที่ใช้ login เครื่องปลายทาง: user ของ key ที่ใช้อยู่ (ใส่ตอนบันทึก key) > ของเครื่อง (Central / Hosts · key ของ Central)
  async getRemoteUserForUserAndTarget(userId: number, targetId: number, fallback: string): Promise<string> {
    const rec = await this.effectiveRecord(userId, targetId);
    return rec?.remoteUser || fallback;
  }

  // หน้า Hosts / My SSH Keys: ผู้ใช้คนนี้เข้าแต่ละเครื่องด้วย user / key อะไร
  async summaryForUser(userId: number, targets: { id: number; sshUsername: string }[]) {
    const own = await this.prisma.sshKey.findMany({ where: { userId }, select: { targetId: true, fingerprint: true, remoteUser: true } });
    const central = this.centralKeyInfo();
    const out: Record<number, { loginAs: string; key: string; owner: string | null; fingerprint: string | null; custom: boolean }> = {};
    for (const t of targets) {
      const mine = own.find((k) => k.targetId === t.id);
      out[t.id] = mine
        ? { loginAs: mine.remoteUser || t.sshUsername, key: 'own', owner: null, fingerprint: mine.fingerprint, custom: !!mine.remoteUser }
        : central.enabled
          ? { loginAs: t.sshUsername, key: 'central', owner: null, fingerprint: central.fingerprint ?? null, custom: false }
          : { loginAs: t.sshUsername, key: 'none', owner: null, fingerprint: null, custom: false };
    }
    return out;
  }

  // key ที่ใช้กับเครื่อง = key ของผู้ใช้เอง (ไม่มี -> key ของ Central ถ้าเปิดไว้)
  private effectiveRecord(userId: number, targetId: number) {
    return this.prisma.sshKey.findUnique({ where: { userId_targetId: { userId, targetId } } });
  }

  async upsertKeyForTarget(
    userId: number,
    targetId: number,
    privateKeyPem: string,
    passphrase?: string,
    sudoMode?: string,
    sudoPassword?: string,
    remoteUser?: string,
  ) {
    const ru = cleanRemoteUser(remoteUser);
    if (!ru) throw new BadRequestException('ต้องใส่ user บนเครื่องที่ key นี้ใช้ login ก่อนบันทึก');
    let parsedKey;
    try {
      parsedKey = sshpk.parsePrivateKey(privateKeyPem, 'auto', { passphrase });
    } catch {
      throw new BadRequestException('Invalid private key format (or wrong passphrase)');
    }

    const mode = sudoMode ?? 'none';
    if (!VALID_SUDO_MODES.includes(mode)) {
      throw new BadRequestException(`Invalid sudoMode "${mode}"`);
    }

    const existing = await this.prisma.sshKey.findUnique({
      where: { userId_targetId: { userId, targetId } },
    });

    let encryptedSudoPassword: string | null = null;
    if (mode === 'password') {
      if (sudoPassword) {
        encryptedSudoPassword = encrypt(sudoPassword);
      } else if (existing?.sudoMode === 'password' && existing.encryptedSudoPassword) {
        encryptedSudoPassword = existing.encryptedSudoPassword;
      } else {
        throw new BadRequestException('sudoPassword is required when sudoMode is "password"');
      }
    }

    const publicKey = parsedKey.toPublic().toString('ssh');
    const fingerprint = parsedKey.fingerprint('sha256').toString();
    const encryptedPrivateKey = encrypt(privateKeyPem);

    const changes = existing
      ? this.describeChanges(existing, {
          fingerprint,
          remoteUser: ru,
          sudoMode: mode,
          sudoPasswordChanged: mode === 'password' && !!sudoPassword,
        })
      : [`key ${fingerprint}`, `ssh user: ${ru}`, `sudo mode: ${mode}`];
    await this.logKeyChange(userId, targetId, existing ? 'sshkey.update' : 'sshkey.create', changes);

    return this.prisma.sshKey.upsert({
      where: { userId_targetId: { userId, targetId } },
      update: {
        publicKey,
        fingerprint,
        encryptedPrivateKey,
        sudoMode: mode,
        encryptedSudoPassword,
        remoteUser: ru,
      },
      create: {
        userId,
        targetId,
        publicKey,
        fingerprint,
        encryptedPrivateKey,
        sudoMode: mode,
        encryptedSudoPassword,
        remoteUser: ru,
      },
      select: this.publicSelect(),
    });
  }

  async listOwnKeys(userId: number) {
    return this.prisma.sshKey.findMany({
      where: { userId },
      select: this.publicSelect(),
    });
  }

  async getOwnKeyForTarget(userId: number, targetId: number) {
    return this.prisma.sshKey.findUnique({
      where: { userId_targetId: { userId, targetId } },
      select: this.publicSelect(),
    });
  }

  async deleteOwnKeyForTarget(userId: number, targetId: number) {
    const existing = await this.prisma.sshKey.findUnique({ where: { userId_targetId: { userId, targetId } } });
    await this.prisma.sshKey
      .delete({ where: { userId_targetId: { userId, targetId } } })
      .catch(() => undefined);
    if (existing) {
      await this.logKeyChange(userId, targetId, 'sshkey.delete', [`key ${existing.fingerprint}`, `ssh user: ${existing.remoteUser ?? '-'}`]);
    }
    return { deleted: true };
  }

  // แก้ SSH user / sudo ของเครื่องนี้โดยไม่ต้องวาง private key ใหม่ (รหัส sudo ของแต่ละเครื่องแยกกัน: (ผู้ใช้, เครื่อง))
  async updateSettings(
    userId: number,
    targetId: number,
    dto: { remoteUser?: string; sudoMode?: string; sudoPassword?: string },
  ) {
    const existing = await this.prisma.sshKey.findUnique({ where: { userId_targetId: { userId, targetId } } });
    if (!existing) throw new NotFoundException('ยังไม่มี key ของคุณสำหรับเครื่องนี้ - ใส่ private key ก่อน');
    const ru = dto.remoteUser !== undefined ? cleanRemoteUser(dto.remoteUser) : existing.remoteUser;
    if (!ru) throw new BadRequestException('ต้องใส่ SSH user ของเครื่องนี้');
    const mode = dto.sudoMode ?? existing.sudoMode;
    if (!VALID_SUDO_MODES.includes(mode)) throw new BadRequestException(`Invalid sudoMode "${mode}"`);
    let encryptedSudoPassword: string | null = null;
    if (mode === 'password') {
      if (dto.sudoPassword) encryptedSudoPassword = encrypt(dto.sudoPassword);
      else if (existing.sudoMode === 'password' && existing.encryptedSudoPassword) encryptedSudoPassword = existing.encryptedSudoPassword;
      else throw new BadRequestException('ต้องใส่รหัส sudo เมื่อเลือก mode password');
    }
    const changes = this.describeChanges(existing, {
      fingerprint: existing.fingerprint,
      remoteUser: ru,
      sudoMode: mode,
      sudoPasswordChanged: mode === 'password' && !!dto.sudoPassword,
    });
    const row = await this.prisma.sshKey.update({
      where: { userId_targetId: { userId, targetId } },
      data: { remoteUser: ru, sudoMode: mode, encryptedSudoPassword },
      select: this.publicSelect(),
    });
    if (changes.length) await this.logKeyChange(userId, targetId, 'sshkey.update', changes);
    return row;
  }

  // ปุ่ม "ทดสอบการเชื่อมต่อ (SSH + sudo)" : ใช้ key / user / sudo ที่จะใช้จริงกับเครื่องนี้
  async testConnection(userId: number, targetId: number) {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    if (!target) throw new NotFoundException('Target machine not found');
    const steps: { step: string; ok: boolean; message: string }[] = [];
    const username = await this.getRemoteUserForUserAndTarget(userId, targetId, target.sshUsername);
    const where = `${username}@${target.host}:${target.port}`;
    let privateKey: string;
    try {
      privateKey = await this.getDecryptedPrivateKeyForUserAndTarget(userId, targetId);
    } catch (e) {
      steps.push({ step: 'key', ok: false, message: e instanceof Error ? e.message : String(e) });
      return { ok: false, target: target.name, where, steps };
    }
    const base = { host: target.host, port: target.port, username, privateKey, timeoutMs: 15000 };
    try {
      const r = await this.sshExec.exec({ ...base, command: 'id -un; hostname' });
      const [who, host] = r.stdout.trim().split('\n');
      steps.push({ step: 'ssh', ok: r.code === 0, message: r.code === 0 ? `login ได้ เป็น ${who} บน ${host}` : r.stderr.trim() || `exit ${r.code}` });
    } catch (e) {
      steps.push({ step: 'ssh', ok: false, message: e instanceof Error ? e.message : String(e) });
      return { ok: false, target: target.name, where, steps };
    }
    const rec = await this.effectiveRecord(userId, targetId);
    const mode = rec?.sudoMode ?? 'none';
    if (mode === 'none') {
      steps.push({ step: 'sudo', ok: true, message: 'ไม่ได้ใช้ sudo (mode none) - คำสั่งที่ต้องใช้ sudo จะถูกปฏิเสธ' });
    } else {
      const prefix = await this.getSudoPrefixForUserAndTarget(userId, targetId);
      const pw = await this.getDecryptedSudoPasswordForUserAndTarget(userId, targetId);
      try {
        const r = await this.sshExec.exec({ ...base, command: `${prefix}id -un`, sudoPassword: pw ?? undefined });
        const ok = r.code === 0 && r.stdout.trim().split('\n').pop() === 'root';
        steps.push({ step: 'sudo', ok, message: ok ? `sudo ได้ (mode ${mode})` : r.stderr.trim() || r.stdout.trim() || `exit ${r.code}` });
      } catch (e) {
        steps.push({ step: 'sudo', ok: false, message: e instanceof SshExecError || e instanceof Error ? e.message : String(e) });
      }
    }
    return { ok: steps.every((s) => s.ok), target: target.name, where, steps };
  }

  // รายการที่เปลี่ยน (ไม่บันทึกรหัสผ่าน)
  private describeChanges(
    before: { fingerprint: string; remoteUser: string | null; sudoMode: string },
    after: { fingerprint: string; remoteUser: string; sudoMode: string; sudoPasswordChanged: boolean },
  ): string[] {
    const out: string[] = [];
    if (before.fingerprint !== after.fingerprint) out.push(`key: ${before.fingerprint} -> ${after.fingerprint}`);
    if ((before.remoteUser ?? '') !== after.remoteUser) out.push(`ssh user: ${before.remoteUser ?? '-'} -> ${after.remoteUser}`);
    if (before.sudoMode !== after.sudoMode) out.push(`sudo mode: ${before.sudoMode} -> ${after.sudoMode}`);
    if (after.sudoPasswordChanged) out.push('sudo password: เปลี่ยน');
    return out;
  }

  private async logKeyChange(userId: number, targetId: number, op: string, changes: string[]) {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    const row = await this.audit.start({ userId, operationType: op, targetId, targetName: target?.name, detail: changes.join('\n') });
    await this.audit.finish(row.id, 'success');
  }

  async listAllPublicKeys() {
    return this.prisma.sshKey.findMany({
      select: {
        targetId: true,
        publicKey: true,
        fingerprint: true,
        sudoMode: true,
        createdAt: true,
        target: { select: { name: true } },
        user: { select: { id: true, email: true, displayName: true, role: true } },
      },
    });
  }

  // SSH key ของ Central Monitor (mount อ่านอย่างเดียว) ใช้แทนเมื่อผู้ใช้ยังไม่ได้ใส่ key ของตัวเองสำหรับเครื่องนั้น
  // ปิดได้ด้วย DEPLOY_USE_CENTRAL_KEY=0 ใน docker/.env
  private centralKeyPath(): string | null {
    if ((process.env.DEPLOY_USE_CENTRAL_KEY ?? '1').trim() === '0') return null;
    const p = process.env.CENTRAL_SSH_KEY;
    try {
      return p && fs.statSync(p).isFile() && fs.statSync(p).size > 0 ? p : null;
    } catch {
      return null;
    }
  }

  // สำหรับหน้า My SSH Key: เปิดใช้อยู่ไหม + fingerprint (ไม่ส่ง key ออกไป)
  centralKeyInfo(): { enabled: boolean; fingerprint?: string } {
    const p = this.centralKeyPath();
    if (!p) return { enabled: false };
    try {
      const k = sshpk.parsePrivateKey(fs.readFileSync(p, 'utf8'), 'auto');
      return { enabled: true, fingerprint: k.fingerprint('sha256').toString() };
    } catch {
      return { enabled: false };
    }
  }

  // Internal use only (terminal/build/compose exec services) — never exposed via a controller
  async getDecryptedPrivateKeyForUserAndTarget(userId: number, targetId: number): Promise<string> {
    const record = await this.effectiveRecord(userId, targetId);
    if (!record) {
      const central = this.centralKeyPath();
      if (central) return fs.readFileSync(central, 'utf8');
      throw new BadRequestException('No SSH key registered for this user on this target');
    }
    return decrypt(record.encryptedPrivateKey);
  }

  async getSudoPrefixForUserAndTarget(userId: number, targetId: number): Promise<string> {
    const record = await this.effectiveRecord(userId, targetId);
    if (!record) return '';
    if (record.sudoMode === 'nopasswd') return 'sudo -n ';
    if (record.sudoMode === 'password') return `sudo -S -p '${SUDO_PROMPT}' `;
    return '';
  }

  async getDecryptedSudoPasswordForUserAndTarget(
    userId: number,
    targetId: number,
  ): Promise<string | null> {
    const record = await this.effectiveRecord(userId, targetId);
    if (!record?.encryptedSudoPassword) return null;
    return decrypt(record.encryptedSudoPassword);
  }

  private publicSelect() {
    return {
      targetId: true,
      publicKey: true,
      fingerprint: true,
      sudoMode: true,
      remoteUser: true,
      createdAt: true,
      updatedAt: true,
    };
  }
}
