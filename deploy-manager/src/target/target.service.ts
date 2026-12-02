import { BadGatewayException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class TargetService {
  constructor(private prisma: PrismaService) {}

  create(data: {
    name: string;
    host: string;
    port?: number;
    sshUsername: string;
    composeFilePath?: string;
  }) {
    return this.prisma.target.create({
      data: { ...data, port: data.port ?? 22 },
    });
  }

  update(
    id: number,
    data: Partial<{
      name: string;
      host: string;
      port: number;
      sshUsername: string;
      composeFilePath: string;
    }>,
  ) {
    return this.prisma.target.update({ where: { id }, data });
  }

  findAll() {
    return this.prisma.target.findMany();
  }

  // รายชื่อเครื่อง Linux (SSH) จาก Central Monitor สำหรับปุ่มนำเข้าในหน้า Hosts
  // exists = มีใน Deploy Manager แล้ว (ชื่อเดียวกัน หรือ host + port เดียวกัน)
  async centralHosts() {
    const url = process.env.CENTRAL_API_URL;
    const token = process.env.CENTRAL_API_TOKEN;
    if (!url || !token) {
      throw new BadGatewayException('ยังไม่ได้เชื่อมกับ Central Monitor (CENTRAL_API_URL / DEPLOY_CENTRAL_TOKEN)');
    }
    let rows: { name: string; host: string; port: number; user: string; group: string }[];
    try {
      const res = await fetch(`${url.replace(/\/$/, '')}/api/internal/ssh-hosts`, {
        headers: { 'X-Central-Token': token },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      rows = await res.json();
    } catch (e) {
      throw new BadGatewayException(
        `อ่านรายชื่อเครื่องจาก Central Monitor ไม่ได้: ${e instanceof Error ? e.message : e}`,
      );
    }
    const mine = await this.prisma.target.findMany();
    return rows.map((r) => ({
      ...r,
      exists: mine.some((t) => t.name === r.name || (t.host === r.host && t.port === r.port)),
    }));
  }

  remove(id: number) {
    return this.prisma.target.delete({ where: { id } });
  }
}
