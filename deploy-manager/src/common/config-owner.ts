import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';

// ไฟล์ config (ตาราง ServiceConfig) เป็นของอะไร: key = ชื่อ compose service · managed:<id> = Service · script:<id> = Script
//   ใช้ id ไม่ใช้ชื่อ -> เปลี่ยนชื่อ service / script แล้วไฟล์ config ยังอยู่ · ไม่ชนกับชื่อ compose service
export type ConfigOwner = { kind: 'compose'; name: string } | { kind: 'service' | 'script'; id: number };

export const managedKey = (id: number) => `managed:${id}`;
export const scriptKey = (id: number) => `script:${id}`;

export function parseOwner(key: string): ConfigOwner {
  const m = /^(managed|script):(\d+)$/.exec(key);
  if (!m) return { kind: 'compose', name: key };
  return { kind: m[1] === 'managed' ? 'service' : 'script', id: Number(m[2]) };
}

// id ต้องเป็นของเครื่องเดียวกัน (กันอ้าง service / script ของเครื่องอื่น)
export async function assertOwner(prisma: PrismaService, targetId: number, key: string) {
  const o = parseOwner(key);
  if (o.kind === 'compose') return;
  const row =
    o.kind === 'service'
      ? await prisma.managedService.findUnique({ where: { id: o.id } })
      : await prisma.scriptDefinition.findUnique({ where: { id: o.id } });
  if (!row || row.targetId !== targetId) throw new BadRequestException(`ไม่พบ ${o.kind} #${o.id} บนเครื่องนี้`);
}

// ชื่ออ่านง่ายสำหรับ audit: service "web-api" / script "clear cache" / ชื่อ compose service
export async function ownerLabel(prisma: PrismaService, key: string): Promise<string> {
  const o = parseOwner(key);
  if (o.kind === 'compose') return key;
  const row =
    o.kind === 'service'
      ? await prisma.managedService.findUnique({ where: { id: o.id } })
      : await prisma.scriptDefinition.findUnique({ where: { id: o.id } });
  const name = row ? ('name' in row ? row.name : row.label) : `#${o.id} (ลบแล้ว)`;
  return `${o.kind} "${name}"`;
}
