import { Injectable, ServiceUnavailableException, UnauthorizedException, ForbiddenException } from '@nestjs/common';

// ผู้ใช้ของ Central Monitor (users.json) ที่ central-api ส่งมา (ไม่มีรหัสผ่าน)
export interface CentralProfile {
  username: string;
  role: 'admin' | 'operator' | 'viewer';
  email: string;
  display_name: string;
  access: { central: string[]; deploy: string[] };
  // เครื่องที่เห็น (ชื่อเครื่อง) null = ทุกเครื่อง
  machines?: string[] | null;
}

// เรียก central-api (/api/internal/*) ด้วย DEPLOY_CENTRAL_TOKEN (header X-Central-Token)
//   auth: ตรวจ user / รหัสผ่านของ central · sso-redeem: แลก ticket จาก /deploy/sso · user: สิทธิ์ล่าสุด
//   deploy-event: ส่งการเข้าใช้ (login / logout / เปิดหน้า) ไป Activity log ของ central
@Injectable()
export class CentralClientService {
  private base(): string {
    return (process.env.CENTRAL_API_URL || '').replace(/\/$/, '');
  }

  private headers(): Record<string, string> {
    return { 'Content-Type': 'application/json', 'X-Central-Token': process.env.CENTRAL_API_TOKEN || '' };
  }

  private async call(path: string, init: RequestInit): Promise<Response> {
    if (!this.base() || !process.env.CENTRAL_API_TOKEN) {
      throw new ServiceUnavailableException('ยังไม่ได้เชื่อม Central Monitor (CENTRAL_API_URL / DEPLOY_CENTRAL_TOKEN)');
    }
    try {
      return await fetch(`${this.base()}${path}`, { ...init, headers: this.headers(), signal: AbortSignal.timeout(10000) });
    } catch {
      throw new ServiceUnavailableException('ติดต่อ Central Monitor ไม่ได้');
    }
  }

  private async profile(res: Response): Promise<CentralProfile> {
    if (res.status === 401) throw new UnauthorizedException('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
    if (res.status === 403) throw new ForbiddenException('บัญชีนี้ยังไม่ได้รับสิทธิ์ Deploy Manager (ให้ admin เพิ่มใน Central > User Management)');
    if (res.status === 404) throw new UnauthorizedException('ไม่พบผู้ใช้ใน Central Monitor');
    if (!res.ok) throw new ServiceUnavailableException(`Central Monitor ตอบผิดพลาด (${res.status})`);
    return ((await res.json()) as { user: CentralProfile }).user;
  }

  async auth(username: string, password: string, ip?: string) {
    return this.profile(await this.call('/api/internal/auth', { method: 'POST', body: JSON.stringify({ username, password, ip }) }));
  }

  async redeem(ticket: string) {
    const res = await this.call('/api/internal/sso-redeem', { method: 'POST', body: JSON.stringify({ ticket }) });
    if (res.status === 401) throw new UnauthorizedException('ลิงก์เข้าสู่ระบบหมดอายุหรือถูกใช้ไปแล้ว ลองเปิดจาก Central Monitor อีกครั้ง');
    return this.profile(res);
  }

  async user(username: string) {
    return this.profile(await this.call(`/api/internal/user?username=${encodeURIComponent(username)}`, { method: 'GET' }));
  }

  // ไม่รอผล / ไม่ทำให้งานหลักล้ม
  event(body: { user: string; action: string; ok: boolean; target?: string | null; detail?: string | null; error?: string | null }) {
    if (!this.base() || !process.env.CENTRAL_API_TOKEN) return;
    fetch(`${this.base()}/api/internal/deploy-event`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    }).catch(() => undefined);
  }
}
