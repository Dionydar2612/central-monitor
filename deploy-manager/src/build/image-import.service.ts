import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import { AuditService } from '../audit/audit.service';
import { keepTail, shQuote } from '../common/shell';
import { PrismaService } from '../prisma/prisma.service';
import { ActionLockService } from '../remote-command/action-lock.service';
import { RemoteCommandService, RemoteConn } from '../remote-command/remote-command.service';

// tag ตามรูปแบบที่ docker รับ
export const TAG_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
export const IMPORT_EXT_RE = /\.(tar|tar\.gz|tgz)$/i;
export const IMPORT_MAX_MB = Math.max(1, Number(process.env.IMAGE_IMPORT_MAX_MB) || 4096);
const UPLOAD_TIMEOUT_MS = 60 * 60_000;
const LOAD_TIMEOUT_MS = 30 * 60_000;

type Jwt = { sub: number; role?: string; machines?: string[] | null };
type UploadedFile = { originalname: string; path: string; size: number };

function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(path)
      .on('data', (d) => h.update(d))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject);
  });
}

// Import image สำเร็จรูป (ไฟล์จาก docker save) แทนการ build:
//   อัปโหลดลงดิสก์ของ backend (ไม่โหลดทั้งไฟล์เข้าหน่วยความจำ) -> โฟลเดอร์ชั่วคราวส่วนตัวใต้ /tmp บนเครื่องปลายทาง
//   -> docker load -> docker tag <image ในไฟล์> <imageName>:<tag> -> ลบไฟล์ชั่วคราวทั้งสองฝั่ง
@Injectable()
export class ImageImportService {
  private readonly logger = new Logger('ImageImport');

  constructor(
    private prisma: PrismaService,
    private remote: RemoteCommandService,
    private locks: ActionLockService,
    private audit: AuditService,
  ) {}

  async start(user: Jwt, targetId: number, profileId: number, tagRaw: string, file: UploadedFile | undefined, cmTicketRaw: string) {
    const cleanupLocal = () => file?.path && fs.promises.unlink(file.path).catch(() => undefined);
    try {
      if (!file) throw new BadRequestException('ต้องแนบไฟล์ image (.tar / .tar.gz / .tgz จาก docker save)');
      if (!IMPORT_EXT_RE.test(file.originalname)) throw new BadRequestException('ไฟล์ต้องเป็น .tar, .tar.gz หรือ .tgz (จาก docker save)');
      const tag = (tagRaw ?? '').trim();
      if (!TAG_RE.test(tag)) throw new BadRequestException('tag ไม่ถูกต้อง (A-Z a-z 0-9 _ . - ยาวไม่เกิน 128 ขึ้นต้นด้วยตัวอักษร / ตัวเลข / _)');
      const cmTicket = (cmTicketRaw ?? '').trim();
      if (!cmTicket) throw new BadRequestException('ต้องกรอก CM ticket');
      const target = await this.prisma.target.findUnique({ where: { id: targetId } });
      if (!target) throw new NotFoundException('Target machine not found');
      this.remote.assertMachine(user, target.name);
      const profile = await this.prisma.buildProfile.findUnique({ where: { id: profileId } });
      if (!profile || profile.targetId !== targetId) throw new NotFoundException('ไม่พบ profile นี้บนเครื่องนี้');
      if (profile.kind !== 'import' || !profile.imageName) {
        throw new BadRequestException(`profile "${profile.label}" เป็นประเภท Build - ใช้กับปุ่มเริ่ม Build (Import ใช้ได้เฉพาะ profile ประเภท Import image)`);
      }
      const lockKey = `import:${profile.id}`;
      this.locks.acquire(lockKey, `profile "${profile.label}" กำลัง import อยู่ (ทำได้ทีละ 1 import ต่อ profile)`);
      try {
        const conn = await this.remote.connect(user.sub, targetId);
        const job = await this.prisma.buildJob.create({
          data: { targetId, buildProfileId: profile.id, userId: user.sub, tag, sourceName: file.originalname, kind: 'import', status: 'running' },
        });
        const dest = `${profile.imageName}:${tag}`;
        const entry = await this.audit.start({
          userId: user.sub,
          operationType: 'image.import',
          targetId,
          targetName: target.name,
          detail: `${profile.label} -> ${dest}\nfile: ${file.originalname} (${file.size} bytes)`,
          cmTicket,
        });
        this.run(job.id, entry.id, conn, file, dest, profile.label, lockKey).catch((e) =>
          this.logger.error(`job ${job.id}: ${e instanceof Error ? e.message : e}`),
        );
        return job;
      } catch (e) {
        this.locks.release(lockKey);
        throw e;
      }
    } catch (e) {
      await cleanupLocal();
      throw e;
    }
  }

  private async run(jobId: number, auditId: number, conn: RemoteConn, file: UploadedFile, dest: string, label: string, lockKey: string) {
    let log = '';
    const detail: string[] = [`${label} -> ${dest}`, `file: ${file.originalname}`, `size: ${file.size} bytes`];
    const step = async (msg: string) => {
      log += `[${new Date().toISOString().slice(11, 19)}] ${msg}\n`;
      await this.prisma.buildJob.update({ where: { id: jobId }, data: { log: keepTail(log, 200_000) } }).catch(() => undefined);
    };
    const sh = (cmd: string, timeoutMs = 60_000, stdin?: NodeJS.ReadableStream) =>
      this.remote.run(conn, cmd, { timeoutMs, stdin, useSudo: false });
    const docker = (args: string, timeoutMs = 120_000) =>
      this.remote.run(conn, `${conn.sudoPrefix}docker ${args}`, { timeoutMs, useSudo: true });
    const out = (r: { stdout: string; stderr: string; code: number | null }) => (r.stderr.trim() || r.stdout.trim() || `exit ${r.code}`).slice(-2000);
    let dir = '';
    let ok = false;
    let error: string | undefined;
    try {
      await step(`คำนวณ sha256 ของไฟล์ ${file.originalname} (${(file.size / 1048576).toFixed(1)} MB)`);
      const sha = await sha256File(file.path);
      detail.push(`sha256: ${sha}`);
      await step(`sha256 ${sha}`);

      // พื้นที่ว่างใน /tmp บนเครื่องปลายทางก่อนอัปโหลด
      const df = await sh(`df -Pk /tmp | awk 'NR==2 {print $4}'`);
      const freeKb = Number(df.stdout.trim());
      if (Number.isFinite(freeKb) && freeKb > 0 && freeKb * 1024 < file.size * 1.05 + 50 * 1048576) {
        throw new Error(`พื้นที่ว่างใน /tmp บน ${conn.targetName} ไม่พอ (ว่าง ${(freeKb / 1024).toFixed(0)} MB ต้องการ ~${(file.size / 1048576 + 50).toFixed(0)} MB)`);
      }
      await step(`/tmp บน ${conn.targetName} ว่าง ${Number.isFinite(freeKb) ? `${(freeKb / 1024).toFixed(0)} MB` : '(ไม่ทราบ)'}`);

      const mk = await sh('umask 077; mktemp -d /tmp/idm-import.XXXXXXXX');
      dir = mk.stdout.trim().split('\n').pop() ?? '';
      if (mk.code !== 0 || !/^\/tmp\/idm-import\.[A-Za-z0-9]+$/.test(dir)) throw new Error(`สร้างโฟลเดอร์ชั่วคราวไม่ได้: ${out(mk)}`);
      const remoteFile = `${dir}/image${/\.tar$/i.test(file.originalname) ? '.tar' : '.tar.gz'}`;
      await step(`อัปโหลดไป ${conn.targetName}:${remoteFile}`);
      const t0 = Date.now();
      const up = await sh(`cat > ${shQuote(remoteFile)} && wc -c < ${shQuote(remoteFile)}`, UPLOAD_TIMEOUT_MS, fs.createReadStream(file.path));
      const got = Number(up.stdout.trim().split('\n').pop());
      if (up.code !== 0 || got !== file.size) throw new Error(`อัปโหลดไม่ครบ (ได้ ${got || 0} / ${file.size} bytes): ${out(up)}`);
      await step(`อัปโหลดเสร็จ ${((Date.now() - t0) / 1000).toFixed(1)} วินาที`);

      await step('docker load');
      const load = await docker(`load -i ${shQuote(remoteFile)}`, LOAD_TIMEOUT_MS);
      log += load.stdout + (load.stderr ? load.stderr : '');
      if (load.code !== 0) throw new Error(`docker load ล้มเหลว: ${out(load)}`);
      const loaded = [
        ...new Set(
          (load.stdout + '\n' + load.stderr)
            .split('\n')
            .map((l) => /^Loaded image(?: ID)?:\s*(\S+)/.exec(l.trim())?.[1])
            .filter((x): x is string => !!x),
        ),
      ];
      if (!loaded.length) throw new Error('ไม่พบ image ในไฟล์ (ไฟล์ต้องมาจาก docker save)');
      if (loaded.length > 1) throw new Error(`ไฟล์มีหลาย image (${loaded.length}): ${loaded.join(', ')} - ต้องมี image เดียวต่อไฟล์`);
      detail.push(`image in file: ${loaded[0]}`);
      await step(`image ในไฟล์: ${loaded[0]}`);

      const tagr = await docker(`tag ${shQuote(loaded[0])} ${shQuote(dest)}`);
      if (tagr.code !== 0) throw new Error(`docker tag ล้มเหลว: ${out(tagr)}`);
      const insp = await docker(`image inspect -f '{{.Id}}' ${shQuote(dest)}`);
      const imageId = insp.stdout.trim().split('\n').pop() ?? '';
      detail.push(`result: ${dest}`, `image id: ${imageId || '(ไม่ทราบ)'}`);
      await step(`tag เป็น ${dest} (image id ${imageId})`);
      ok = true;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      log += `[${new Date().toISOString().slice(11, 19)}] ล้มเหลว: ${error}\n`;
    } finally {
      // ลบไฟล์ชั่วคราวทั้งสองฝั่ง แล้วค่อยบอกว่าจบ (สถานะ success / failed = ทำครบทุกขั้นแล้ว)
      if (dir) {
        const rm = await sh(`rm -rf ${shQuote(dir)}`).catch((e) => ({ code: 1, stdout: '', stderr: String(e) }));
        log += `[${new Date().toISOString().slice(11, 19)}] ลบไฟล์ชั่วคราว ${dir}${rm.code === 0 ? '' : ` ไม่สำเร็จ: ${rm.stderr}`}\n`;
      }
      await fs.promises.unlink(file.path).catch(() => undefined);
      this.locks.release(lockKey);
      await this.finish(jobId, auditId, ok, log, detail, error);
    }
  }

  private async finish(jobId: number, auditId: number, ok: boolean, log: string, detail: string[], error?: string) {
    await this.prisma.buildJob.update({
      where: { id: jobId },
      data: { status: ok ? 'success' : 'failed', exitCode: ok ? 0 : 1, log: keepTail(log, 200_000), finishedAt: new Date() },
    });
    await this.audit.finish(auditId, ok ? 'success' : 'failed', error, detail.join('\n'));
  }
}
