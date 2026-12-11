import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

// เครื่องที่เห็น (Central Monitor > User Management): ผู้ใช้ที่ไม่ใช่ ADMIN ที่ถูกจำกัดเครื่อง (token มี machines)
//   ทุก endpoint ที่อ้างถึงเครื่อง (:targetId · /targets/:id · ?targetId=) ต้องเป็นเครื่องที่อยู่ในรายชื่อ
//   machines = null / ไม่มี = เห็นทุกเครื่อง
@Injectable()
export class MachineGuard implements CanActivate {
  constructor(private prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const user = req.user;
    if (!user || user.role === 'ADMIN' || !Array.isArray(user.machines)) return true;
    const isTargets = String(req.route?.path || req.path || '').replace(/^\/api/, '').startsWith('/targets/');
    const raw = req.params?.targetId ?? (isTargets ? req.params?.id : undefined) ?? req.query?.targetId;
    if (raw === undefined || raw === '') return true;
    const t = await this.prisma.target.findUnique({ where: { id: Number(raw) } });
    if (t && !user.machines.includes(t.name)) {
      throw new ForbiddenException('ไม่มีสิทธิ์เครื่องนี้ (ขอสิทธิ์จาก admin ที่ Central Monitor > User Management)');
    }
    return true;
  }
}
