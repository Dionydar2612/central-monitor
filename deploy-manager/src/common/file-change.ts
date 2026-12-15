import { BadRequestException } from '@nestjs/common';
import { shQuote } from './shell';

// แก้ไฟล์บนเครื่องปลายทางแบบมีหลักฐาน (Audit Log v1.2): path · backup อยู่ที่ไหน · ขนาด + sha256 ก่อน / หลัง
//   backup ไฟล์เดิมไม่สำเร็จ = ไม่เขียนทับ (เดิมเขียนทับไปเลย)
export type Run = (command: string) => Promise<{ stdout: string; stderr: string; code: number | null }>;

export interface FileInfo {
  exists: boolean;
  size: number;
  sha256: string;
}

// ข้อผิดพลาดที่มีรายละเอียดสำหรับ audit ติดมาด้วย
export class FileChangeError extends BadRequestException {
  constructor(
    message: string,
    public readonly auditLines: string[],
  ) {
    super(message);
  }
}

export async function fileInfo(run: Run, sudoPrefix: string, path: string): Promise<FileInfo> {
  const q = shQuote(path);
  const r = await run(`${sudoPrefix}sh -c ${shQuote(`if [ -f ${q} ]; then wc -c < ${q}; sha256sum ${q} | cut -c1-64; else echo __MISSING__; fi`)}`);
  const lines = r.stdout.trim().split('\n').map((l) => l.trim());
  if (r.code !== 0 || lines[0] === '__MISSING__' || lines.length < 2) return { exists: false, size: 0, sha256: '' };
  return { exists: true, size: Number(lines[0]) || 0, sha256: lines[1] };
}

export const showInfo = (i: FileInfo) => (i.exists ? `${i.size} bytes sha256:${i.sha256.slice(0, 12)}` : '(ไม่มีไฟล์)');

export function backupPathFor(path: string) {
  return `${path}.bak.${new Date().toISOString().replace(/[:.]/g, '-')}`;
}

// เขียน content ลง path: backup ไฟล์เดิม (ต้องสำเร็จ) -> เขียน -> ตรวจขนาด / sha256 ใหม่
//   head = บรรทัดแรกของรายละเอียด เช่น "config: web/env" · restoredFrom = กู้จาก backup ไหน
export async function writeWithBackup(opts: {
  run: Run;
  sudoPrefix: string;
  path: string;
  content: string;
  head?: string;
  restoredFrom?: string;
}): Promise<{ backupPath: string | null; lines: string[] }> {
  const { run, sudoPrefix, path } = opts;
  const lines: string[] = [];
  if (opts.head) lines.push(opts.head);
  lines.push(`file: ${path}`);
  if (opts.restoredFrom) lines.push(`restored from: ${opts.restoredFrom}`);
  const before = await fileInfo(run, sudoPrefix, path);
  lines.push(`before: ${showInfo(before)}`);

  let backupPath: string | null = null;
  if (before.exists) {
    backupPath = backupPathFor(path);
    const b = await run(`${sudoPrefix}cp -p ${shQuote(path)} ${shQuote(backupPath)}`);
    if (b.code !== 0) {
      lines.push(`backup: ล้มเหลว (${(b.stderr.trim() || `exit ${b.code}`).slice(0, 300)}) - ไม่ได้เขียนทับไฟล์`);
      throw new FileChangeError(
        `สำรองไฟล์เดิมไม่สำเร็จ จึงไม่ได้เขียนทับ ${path}: ${(b.stderr.trim() || `exit ${b.code}`).slice(0, 500)}`,
        lines,
      );
    }
  }

  const b64 = Buffer.from(opts.content, 'utf-8').toString('base64');
  const w = await run(`${sudoPrefix}sh -c ${shQuote(`echo ${shQuote(b64)} | base64 -d > ${shQuote(path)}`)}`);
  if (w.code !== 0) {
    if (backupPath) lines.push(`previous version saved as: ${backupPath}`);
    lines.push(`write: ล้มเหลว (${(w.stderr.trim() || `exit ${w.code}`).slice(0, 300)})`);
    throw new FileChangeError(`บันทึก ${path} ไม่สำเร็จ: ${(w.stderr.trim() || `exit ${w.code}`).slice(0, 500)}`, lines);
  }
  const after = await fileInfo(run, sudoPrefix, path);
  lines.push(`after: ${showInfo(after)}${before.exists && before.sha256 === after.sha256 ? ' (content unchanged)' : ''}`);
  lines.push(`previous version saved as: ${backupPath ?? '(ไม่มีไฟล์เดิม)'}`);
  return { backupPath, lines };
}
