import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as sshpk from 'sshpk';
import { PrismaService } from '../prisma/prisma.service';
import { CentralClientService } from '../auth/central-client.service';
import { SshExecService } from '../terminal/ssh-exec.service';

// user บนเครื่องปลายทาง (ชื่อแบบ Linux)
const REMOTE_USER_RE = /^[a-z_][a-z0-9_.-]{0,31}\$?$/i;
function cleanRemoteUser(v?: string | null): string | null {
  const u = (v ?? '').trim();
  if (!u) return null;
  if (!REMOTE_USER_RE.test(u)) throw new BadRequestException(`ชื่อ user บนเครื่องไม่ถูกต้อง: ${u}`);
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
    private central: CentralClientService,
    private sshExec: SshExecService,
  ) {}

  // user ที่ใช้ login เครื่องปลายทาง: ที่ผู้ใช้เลือกเอง > ของ key ที่ใช้อยู่ > ของเครื่อง (Central / Hosts)
  async getRemoteUserForUserAndTarget(userId: number, targetId: number, fallback: string): Promise<string> {
    const choice = await this.prisma.sshKeyChoice.findUnique({ where: { userId_targetId: { userId, targetId } } });
    if (choice?.remoteUser) return choice.remoteUser;
    const rec = await this.effectiveRecord(userId, targetId);
    return rec?.remoteUser || fallback;
  }

  // รายชื่อ user บนเครื่องปลายทาง (getent passwd ผ่าน SSH ด้วย key / user ที่ใช้อยู่) ให้เลือกแทนการพิมพ์เอง
  //   แสดง root + uid >= 1000 ที่ shell login ได้ + user ที่ login อยู่ · บอกกลุ่ม sudo / wheel / docker
  async remoteUsers(userId: number, targetId: number) {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    if (!target) throw new NotFoundException('Target machine not found');
    const loginAs = await this.getRemoteUserForUserAndTarget(userId, targetId, target.sshUsername);
    const privateKey = await this.getDecryptedPrivateKeyForUserAndTarget(userId, targetId);
    const r = await this.sshExec.exec({
      host: target.host,
      port: target.port,
      username: loginAs,
      privateKey,
      command: 'echo "CM_ME=$(id -un)"; getent passwd 2>/dev/null || cat /etc/passwd; echo CM_GROUPS; getent group sudo wheel docker admin 2>/dev/null',
      timeoutMs: 15000,
    }).catch((e: Error) => {
      throw new BadRequestException(`เชื่อมต่อ ${loginAs}@${target.host} ไม่ได้: ${e.message} (พิมพ์ชื่อ user เองได้)`);
    });
    if (r.code !== 0 && !r.stdout.includes('CM_GROUPS')) {
      throw new BadRequestException(`อ่านรายชื่อ user ไม่ได้: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
    }
    const [passwdPart, groupPart = ''] = r.stdout.split('CM_GROUPS');
    const me = /CM_ME=(\S+)/.exec(passwdPart)?.[1] ?? null;
    const groups: Record<string, string[]> = {};
    for (const line of groupPart.split('\n')) {
      const [g, , , members] = line.trim().split(':');
      if (!g) continue;
      for (const m of (members || '').split(',').filter(Boolean)) (groups[m] ??= []).push(g);
    }
    const users = passwdPart
      .split('\n')
      .map((l) => l.trim().split(':'))
      .filter((f) => f.length >= 7)
      .map(([name, , uid, , , home, shell]) => ({ name, uid: Number(uid), home, shell, groups: groups[name] ?? [] }))
      .filter((u) => u.name === me || u.uid === 0 || (u.uid >= 1000 && u.uid < 65534 && !/(nologin|false|sync)$/.test(u.shell)))
      .sort((a, b) => a.uid - b.uid);
    return { target: target.name, host: target.host, loginAs, me, defaultUser: target.sshUsername, users };
  }

  // ---------------------------------------------------------------
  // เลือก key ที่ใช้กับแต่ละเครื่อง (My SSH Keys): ของตัวเอง / ของผู้ใช้คนอื่น / ของ Central Monitor
  //   ไม่ได้เลือก = key ของตัวเอง ไม่มีก็ใช้ key ของ Central (ถ้าเปิดไว้)
  //   เลือกผู้ใช้อื่นแต่เขาลบ key ไปแล้ว -> กลับไปใช้ของตัวเอง / Central
  // ---------------------------------------------------------------
  private async effectiveRecord(userId: number, targetId: number) {
    const choice = await this.prisma.sshKeyChoice.findUnique({ where: { userId_targetId: { userId, targetId } } });
    if (choice?.source === 'central') return null;
    if (choice?.source === 'user' && choice.sourceUserId) {
      const rec = await this.prisma.sshKey.findUnique({
        where: { userId_targetId: { userId: choice.sourceUserId, targetId } },
      });
      if (rec) return rec;
    }
    return this.prisma.sshKey.findUnique({ where: { userId_targetId: { userId, targetId } } });
  }

  // ผู้ใช้ทุกคนที่มี key ของเครื่องนี้ + key ของ Central + ตัวเลือกปัจจุบัน (ไม่ส่ง private key)
  async sourcesForTarget(userId: number, targetId: number) {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    if (!target) throw new NotFoundException('Target machine not found');
    const keys = await this.prisma.sshKey.findMany({
      where: { targetId },
      select: { userId: true, fingerprint: true, sudoMode: true, updatedAt: true, remoteUser: true,
                user: { select: { email: true, displayName: true, centralUsername: true } } },
      orderBy: { userId: 'asc' },
    });
    const choice = await this.prisma.sshKeyChoice.findUnique({ where: { userId_targetId: { userId, targetId } } });
    const eff = await this.effectiveRecord(userId, targetId);
    return {
      targetId,
      choice: choice
        ? { source: choice.source, userId: choice.sourceUserId, remoteUser: choice.remoteUser }
        : { source: 'own', userId: null, remoteUser: null },
      defaultUser: target.sshUsername,
      loginAs: choice?.remoteUser || eff?.remoteUser || target.sshUsername,
      using: eff ? { source: eff.userId === userId ? 'own' : 'user', userId: eff.userId, fingerprint: eff.fingerprint }
                 : { source: 'central', userId: null, fingerprint: this.centralKeyInfo().fingerprint ?? null },
      central: this.centralKeyInfo(),
      keys: keys.map((k) => ({
        userId: k.userId,
        name: k.user.centralUsername || k.user.displayName || k.user.email,
        email: k.user.email,
        fingerprint: k.fingerprint,
        sudoMode: k.sudoMode,
        remoteUser: k.remoteUser,
        updatedAt: k.updatedAt,
        mine: k.userId === userId,
      })),
    };
  }

  async listChoices(userId: number) {
    const rows = await this.prisma.sshKeyChoice.findMany({ where: { userId } });
    const ids = rows.map((r) => r.sourceUserId).filter((x): x is number => !!x);
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } } });
    const name = (id: number | null) => {
      const u = users.find((x) => x.id === id);
      return u ? u.centralUsername || u.displayName || u.email : null;
    };
    return rows.map((r) => ({ targetId: r.targetId, source: r.source, userId: r.sourceUserId, name: name(r.sourceUserId), remoteUser: r.remoteUser }));
  }

  async setChoice(
    jwtUser: { sub: number; username?: string; email?: string },
    targetId: number,
    source: string,
    sourceUserId?: number | null,
    remoteUser?: string | null,
  ) {
    const userId = jwtUser.sub;
    const ru = cleanRemoteUser(remoteUser);
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    if (!target) throw new NotFoundException('Target machine not found');
    if (!['own', 'central', 'user'].includes(source)) throw new BadRequestException('source ต้องเป็น own / central / user');
    let detail = source;
    if (source === 'central' && !this.centralKeyInfo().enabled) throw new BadRequestException('ไม่ได้เปิดใช้ key ของ Central Monitor');
    if (source === 'user') {
      if (!sourceUserId) throw new BadRequestException('ต้องเลือกผู้ใช้เจ้าของ key');
      const rec = await this.prisma.sshKey.findUnique({
        where: { userId_targetId: { userId: sourceUserId, targetId } },
        include: { user: true },
      });
      if (!rec) throw new BadRequestException('ผู้ใช้นี้ยังไม่มี key ของเครื่องนี้');
      if (sourceUserId === userId) source = 'own';
      else detail = `user ${rec.user.centralUsername || rec.user.email} (${rec.fingerprint})`;
    }
    if (source === 'own' && !ru) {
      await this.prisma.sshKeyChoice.deleteMany({ where: { userId, targetId } });
    } else {
      const data = { source, sourceUserId: source === 'user' ? sourceUserId : null, remoteUser: ru };
      await this.prisma.sshKeyChoice.upsert({
        where: { userId_targetId: { userId, targetId } },
        update: data,
        create: { userId, targetId, ...data },
      });
    }
    this.central.event({
      user: jwtUser.username || jwtUser.email || '',
      action: 'sshkey.choose',
      ok: true,
      target: target.name,
      detail: `ใช้ key: ${detail} · login เป็น: ${ru || 'ตาม key / เครื่อง'}`,
    });
    return this.sourcesForTarget(userId, targetId);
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
    await this.prisma.sshKey
      .delete({ where: { userId_targetId: { userId, targetId } } })
      .catch(() => undefined);
    return { deleted: true };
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
    const choice = await this.prisma.sshKeyChoice.findUnique({ where: { userId_targetId: { userId, targetId } } });
    const record = await this.effectiveRecord(userId, targetId);
    if (!record) {
      if (choice?.source === 'central' && !this.centralKeyPath()) {
        throw new BadRequestException('เลือกใช้ key ของ Central Monitor แต่ไม่ได้เปิดใช้ (DEPLOY_USE_CENTRAL_KEY)');
      }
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
    if (record.sudoMode === 'password') return 'sudo -S -p "" ';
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
