// =====================================================================
// analytics/reader.ts - อ่าน access log ต่อจากตำแหน่งเดิม (checkpoint = inode + byte offset)
// =====================================================================
// - ไม่อ่านทั้งไฟล์ซ้ำ: เริ่มที่ offset เดิม อ่านเฉพาะบรรทัดที่จบด้วย \n แล้ว (บรรทัดที่กำลังเขียนรอรอบหน้า)
// - inode เปลี่ยน (rotate / ไฟล์ถูกแทนที่): หาไฟล์เดิมในโฟลเดอร์ (เช่น .log.1) แล้วอ่านส่วนที่เหลือให้จบก่อน
//   จากนั้นอ่านไฟล์ใหม่ตั้งแต่ต้น (ไฟล์ .gz ไม่อ่าน: ถ้าถูกบีบอัดก่อนอ่านทันจะข้ามส่วนนั้น -> แจ้งใน log)
// - ไฟล์เล็กลงแต่ inode เดิม (truncate) -> เริ่มใหม่จาก 0
// - บรรทัดซ้ำ (อ่านซ้ำ / ไฟล์ถูกคัดลอกมาใหม่ทั้งไฟล์) ถูกกันด้วย sourceEventId = hash ของบรรทัด

import { createReadStream, promises as fsp } from 'fs';
import * as path from 'path';

export interface Checkpoint {
  file: string;
  inode: string;
  offset: number;
}

export interface Batch {
  lines: string[];
  file: string; // path ที่อ่านจริง (อาจเป็นไฟล์ที่ถูก rotate)
  inode: string;
  endOffset: number; // offset หลังบรรทัดสุดท้ายของ batch -> บันทึกเป็น checkpoint ได้ทันที
}

// อ่านช่วง [start, end) เป็น batch ทีละ batchLines บรรทัด (เฉพาะบรรทัดที่มี \n ปิดท้าย)
async function* readRange(file: string, inode: string, start: number, end: number, batchLines: number): AsyncGenerator<Batch> {
  if (end <= start) {
    yield { lines: [], file, inode, endOffset: start }; // ไม่มีอะไรใหม่ แต่ให้ checkpoint ชี้ไฟล์นี้
    return;
  }
  let yielded = false;
  const stream = createReadStream(file, { start, end: end - 1, highWaterMark: 1 << 20 });
  let rest: Buffer = Buffer.alloc(0);
  let pos = start; // offset ของไบต์แรกใน rest
  let lines: string[] = [];
  let lineEnd = start;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    let buf: Buffer = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    let from = 0;
    for (;;) {
      const nl = buf.indexOf(10, from);
      if (nl < 0) break;
      let line = buf.toString('utf8', from, nl);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      lines.push(line);
      lineEnd = pos + nl + 1;
      from = nl + 1;
      if (lines.length >= batchLines) {
        yield { lines, file, inode, endOffset: lineEnd };
        yielded = true;
        lines = [];
      }
    }
    rest = buf.subarray(from);
    pos += from;
    buf = rest;
  }
  if (lines.length || !yielded) yield { lines, file, inode, endOffset: lineEnd };
}

async function findByInode(dir: string, inode: string, skip: string): Promise<string | null> {
  let names: string[] = [];
  try {
    names = await fsp.readdir(dir);
  } catch {
    return null;
  }
  for (const n of names) {
    if (n.endsWith('.gz')) continue;
    const p = path.join(dir, n);
    if (p === skip) continue;
    try {
      const st = await fsp.stat(p);
      if (st.isFile() && String(st.ino) === inode) return p;
    } catch {
      /* ไฟล์หายระหว่างวน */
    }
  }
  return null;
}

export interface ReadPlanNote {
  level: 'info' | 'warn';
  message: string;
}

// อ่านไฟล์ 1 ไฟล์ต่อจาก checkpoint -> batch (ผู้เรียกบันทึก checkpoint หลังบันทึกเหตุการณ์ของ batch แล้ว)
export async function* readIncrement(
  file: string,
  cp: Checkpoint | null,
  batchLines: number,
  notes: ReadPlanNote[],
): AsyncGenerator<Batch> {
  let st;
  try {
    st = await fsp.stat(file);
  } catch (e) {
    notes.push({ level: 'warn', message: `ไม่พบไฟล์ / อ่านไม่ได้: ${file} (${(e as Error).message})` });
    return;
  }
  const inode = String(st.ino);
  let start = 0;
  if (cp && cp.inode === inode) {
    if (st.size < cp.offset) {
      notes.push({ level: 'warn', message: `${file} เล็กลง (truncate) -> อ่านใหม่ตั้งแต่ต้น` });
    } else {
      start = cp.offset;
    }
  } else if (cp && cp.inode !== inode) {
    const old = await findByInode(path.dirname(file), cp.inode, file);
    if (old) {
      const ost = await fsp.stat(old);
      notes.push({ level: 'info', message: `${path.basename(file)} ถูก rotate -> อ่านส่วนที่เหลือจาก ${path.basename(old)}` });
      yield* readRange(old, cp.inode, cp.offset, ost.size, batchLines);
    } else {
      notes.push({
        level: 'warn',
        message: `${path.basename(file)} ถูกแทนที่ / rotate และไม่พบไฟล์เดิม (อาจถูกบีบอัดเป็น .gz) -> อ่านไฟล์ใหม่ตั้งแต่ต้น บรรทัดซ้ำจะถูกข้าม`,
      });
    }
  }
  yield* readRange(file, inode, start, st.size, batchLines);
}
