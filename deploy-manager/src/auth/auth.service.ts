import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { CentralClientService, CentralProfile } from './central-client.service';

// ผู้ใช้ = ผู้ใช้ของ Central Monitor (login ด้วยรหัสของ central หรือ SSO จาก central)
//   สิทธิ์: role admin ของ central = ADMIN (ทุกหน้า) · อื่น ๆ = STAFF + หน้าที่ admin เลือกให้ (access.deploy)
//   แถว User ในฐานข้อมูลนี้ใช้เก็บ SSH key / ประวัติ build ผูกกับ central ด้วย centralUsername
@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private central: CentralClientService,
  ) {}

  private async linkUser(p: CentralProfile) {
    const role = p.role === 'admin' ? 'ADMIN' : 'STAFF';
    const email = (p.email || p.username).toLowerCase();
    const data = { displayName: p.display_name || p.username, role, authProvider: 'CENTRAL' };
    let user = await this.prisma.user.findUnique({ where: { centralUsername: p.username } });
    if (!user) {
      // ผู้ใช้เดิมของ Deploy Manager ที่อีเมลตรงกัน -> ผูกเข้ากับ central (คง SSH key / ประวัติเดิม)
      const byEmail = await this.prisma.user.findUnique({ where: { email } });
      user = byEmail
        ? await this.prisma.user.update({ where: { id: byEmail.id }, data: { ...data, centralUsername: p.username } })
        : await this.prisma.user.create({ data: { ...data, email, centralUsername: p.username, localLoginEnabled: false } });
    } else {
      user = await this.prisma.user.update({ where: { id: user.id }, data });
      if (user.email !== email) {
        user = await this.prisma.user.update({ where: { id: user.id }, data: { email } }).catch(() => user!);
      }
    }
    return user;
  }

  private async issue(p: CentralProfile) {
    if (!p.access?.deploy?.length) throw new ForbiddenException('บัญชีนี้ยังไม่ได้รับสิทธิ์ Deploy Manager');
    const user = await this.linkUser(p);
    const machines = user.role === 'ADMIN' ? null : (p.machines ?? null);
    const payload = { sub: user.id, email: user.email, username: p.username, role: user.role, access: p.access.deploy, machines };
    return {
      accessToken: this.jwtService.sign(payload),
      user: { id: user.id, email: user.email, username: p.username, displayName: user.displayName, role: user.role, access: p.access.deploy, machines },
    };
  }

  async login(username: string, password: string, ip?: string) {
    return this.issue(await this.central.auth(username, password, ip));
  }

  async sso(ticket: string) {
    return this.issue(await this.central.redeem(ticket));
  }

  // เปิดหน้า / ทุกครั้งที่ต้องการ: ดึงสิทธิ์ล่าสุดจาก central (ถูกลบ / ถอนสิทธิ์ -> ออกจากระบบ)
  async refresh(jwtUser: { username?: string }) {
    if (!jwtUser?.username) throw new UnauthorizedException('กรุณาเข้าสู่ระบบใหม่');
    return this.issue(await this.central.user(jwtUser.username));
  }

  logAccess(jwtUser: { username?: string; email?: string }, action: 'logout' | 'view', page?: string) {
    this.central.event({ user: jwtUser?.username || jwtUser?.email || '', action, ok: true, target: page || null, detail: page ? `page=${page}` : null });
  }

  centralUrl() {
    return {
      url: (process.env.CENTRAL_PUBLIC_URL || '').trim(),
      port: Number(process.env.CENTRAL_WEB_PORT) || 8090,
    };
  }
}
