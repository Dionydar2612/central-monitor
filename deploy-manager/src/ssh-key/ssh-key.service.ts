import { BadRequestException, Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import * as sshpk from 'sshpk';
import { PrismaService } from '../prisma/prisma.service';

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
  constructor(private prisma: PrismaService) {}

  async upsertKeyForTarget(
    userId: number,
    targetId: number,
    privateKeyPem: string,
    passphrase?: string,
    sudoMode?: string,
    sudoPassword?: string,
  ) {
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
      },
      create: {
        userId,
        targetId,
        publicKey,
        fingerprint,
        encryptedPrivateKey,
        sudoMode: mode,
        encryptedSudoPassword,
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

  // Internal use only (terminal/build/compose exec services) — never exposed via a controller
  async getDecryptedPrivateKeyForUserAndTarget(userId: number, targetId: number): Promise<string> {
    const record = await this.prisma.sshKey.findUnique({
      where: { userId_targetId: { userId, targetId } },
    });
    if (!record) {
      throw new BadRequestException('No SSH key registered for this user on this target');
    }
    return decrypt(record.encryptedPrivateKey);
  }

  async getSudoPrefixForUserAndTarget(userId: number, targetId: number): Promise<string> {
    const record = await this.prisma.sshKey.findUnique({
      where: { userId_targetId: { userId, targetId } },
    });
    if (!record) return '';
    if (record.sudoMode === 'nopasswd') return 'sudo -n ';
    if (record.sudoMode === 'password') return 'sudo -S -p "" ';
    return '';
  }

  async getDecryptedSudoPasswordForUserAndTarget(
    userId: number,
    targetId: number,
  ): Promise<string | null> {
    const record = await this.prisma.sshKey.findUnique({
      where: { userId_targetId: { userId, targetId } },
    });
    if (!record?.encryptedSudoPassword) return null;
    return decrypt(record.encryptedSudoPassword);
  }

  private publicSelect() {
    return {
      targetId: true,
      publicKey: true,
      fingerprint: true,
      sudoMode: true,
      createdAt: true,
      updatedAt: true,
    };
  }
}
